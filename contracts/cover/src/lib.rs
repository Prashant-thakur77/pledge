//! # Cover pool
//!
//! Trade-credit cover for invoices financed through the register, paid from a
//! pool that underwriters fund. The pool is itself a SEP-41 token: shares are
//! minted on deposit and burned on redemption, as in the vault.
//!
//! Whoever holds a financed invoice can [`buy`](CoverPool::buy) cover before
//! it falls due. The premium rate is set by the rules fixed when the pool was
//! made and by the buyer's history in the passport: each invoice the buyer
//! paid by its due date lowers it, each one seen overdue or disputed raises
//! it, between a floor and a ceiling.
//!
//! If the invoice is still unpaid `wait` seconds after its due date, the
//! holder can [`claim`](CoverPool::claim). In the same transaction the pool
//! pays the covered share of what is still owed and takes the invoice over in
//! the register, so anything the buyer pays later comes to the pool. A
//! disputed invoice cannot be claimed: a dispute is about the goods, not about
//! the buyer's ability to pay.
//!
//! Underwriters can take out only money not set aside for open cover.
#![no_std]

use pledge_kit::{register::RegisterClient, token as ledger};
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    token::TokenClient, token::TokenInterface, Address, BytesN, Env, Map, MuxedAddress, String,
    Symbol, TryFromVal, Val,
};

const DAY: u64 = 86_400;
const MAX_BPS: u32 = 10_000;
/// Shares carry this many more decimals than the asset, and one virtual unit
/// of assets guards the first deposit, as in the vault.
const OFFSET_DECIMALS: u32 = 3;
const VIRTUAL_SHARES: i128 = 1_000;
const VIRTUAL_ASSETS: i128 = 1;
/// About one day of ledgers.
const LEDGER_DAY: u32 = 17_280;
const BUMP: u32 = 120 * LEDGER_DAY;
const THRESHOLD: u32 = BUMP - LEDGER_DAY;

// The register's status numbers.
const PLEDGED: u32 = 1;
const PARTIALLY_PAID: u32 = 2;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    BadRules = 1,
    /// Zero or negative.
    BadAmount = 2,
    /// The register has no such invoice.
    NotFound = 3,
    /// The invoice is not financed and unpaid, or it is disputed.
    NotOpen = 4,
    /// The caller does not hold the invoice in the register.
    NotHolder = 5,
    /// The invoice is financed in another asset.
    WrongToken = 6,
    /// The invoice is already due.
    AlreadyDue = 7,
    /// The invoice falls due later than the rules allow.
    TermTooLong = 8,
    /// The invoice already has cover from this pool.
    AlreadyCovered = 9,
    /// The premium is more than the holder agreed to pay.
    PriceMoved = 10,
    /// The pool cannot set aside that much more.
    PoolFull = 11,
    /// This pool has no open cover on the invoice.
    NoCover = 12,
    /// The wait after the due date has not passed.
    TooEarly = 13,
    /// The invoice is still open, so its cover cannot end yet.
    StillOpen = 14,
    /// The redemption needs money set aside for open cover.
    NotEnoughFree = 15,
    /// The deposit is too small to buy one share unit.
    ZeroShares = 16,
    InsufficientBalance = 17,
}

/// Fixed when the pool is made.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rules {
    pub registry: Address,
    pub passport: Address,
    /// The asset underwriters bring, premiums are paid in and claims are paid
    /// in.
    pub asset: Address,
    /// Share of what is still owed that a claim pays, in basis points.
    pub cover_bps: u32,
    /// Premium for a buyer with no history, in basis points of the cover.
    pub base_rate_bps: u32,
    pub min_rate_bps: u32,
    pub max_rate_bps: u32,
    /// Taken off the rate for each invoice the buyer paid by its due date.
    pub on_time_credit_bps: u32,
    /// Added for each invoice seen overdue or disputed.
    pub late_charge_bps: u32,
    /// Seconds after the due date before a claim is allowed.
    pub wait: u64,
    /// Latest due date accepted, in days from buying cover.
    pub max_term_days: u32,
    /// Most of the pool that can be set aside for open cover, in basis points.
    pub max_reserve_bps: u32,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum State {
    Open = 0,
    /// Paid out; the pool now holds the invoice.
    Claimed = 1,
    /// The invoice was paid or closed, or the holder sold it.
    Ended = 2,
}

/// Cover on one invoice.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cover {
    pub key: BytesN<32>,
    pub holder: Address,
    /// Most a claim can pay.
    pub covered: i128,
    pub premium: i128,
    pub rate_bps: u32,
    /// Unix seconds.
    pub due: u64,
    pub state: State,
    /// What the claim paid.
    pub paid_out: i128,
}

/// The price of cover on one invoice, and the history behind it.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Quote {
    pub covered: i128,
    pub premium: i128,
    pub rate_bps: u32,
    pub history: History,
}

// --- The part of the passport this pool reads ---

/// Same shape as the passport's.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Subject {
    Buyer(BytesN<32>),
    Seller(Address),
}

/// Same shape as the passport's.
#[contracttype]
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct History {
    pub financed: u32,
    pub paid_by_due: u32,
    pub paid_late: u32,
    pub paid_time_unknown: u32,
    pub overdue: u32,
    pub disputed: u32,
    pub closed_elsewhere: u32,
    pub test_keys: u32,
    pub first: u64,
    pub last: u64,
}

#[contractclient(name = "PassportClient")]
pub trait PassportReader {
    fn history(env: Env, subject: Subject) -> History;
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Rules,
    Decimals,
    /// Money set aside for open cover.
    Reserved,
    Cover(BytesN<32>),
}

#[contractevent]
pub struct Deposit {
    #[topic]
    pub from: Address,
    #[topic]
    pub receiver: Address,
    pub assets: i128,
    pub shares: i128,
}

#[contractevent]
pub struct Withdraw {
    #[topic]
    pub owner: Address,
    #[topic]
    pub receiver: Address,
    pub assets: i128,
    pub shares: i128,
}

#[contractevent]
pub struct Covered {
    #[topic]
    pub key: BytesN<32>,
    #[topic]
    pub holder: Address,
    pub covered: i128,
    pub premium: i128,
    pub rate_bps: u32,
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub key: BytesN<32>,
    #[topic]
    pub holder: Address,
    pub paid_out: i128,
}

#[contractevent]
pub struct Ended {
    #[topic]
    pub key: BytesN<32>,
}

/// The fields of a register record this pool uses.
struct Invoice {
    status: u32,
    owner: Option<Address>,
    token: Option<Address>,
    owed: i128,
    paid: i128,
    due: u64,
    buyer_ref: BytesN<32>,
}

#[contract]
pub struct CoverPool;

#[contractimpl]
impl CoverPool {
    pub fn __constructor(env: Env, rules: Rules) -> Result<(), Error> {
        let ok = (1..=MAX_BPS).contains(&rules.cover_bps)
            && rules.min_rate_bps <= rules.base_rate_bps
            && rules.base_rate_bps <= rules.max_rate_bps
            && rules.max_rate_bps <= MAX_BPS
            && (1..=MAX_BPS).contains(&rules.max_reserve_bps)
            && rules.max_term_days > 0;
        if !ok {
            return Err(Error::BadRules);
        }
        let decimals = TokenClient::new(&env, &rules.asset).decimals() + OFFSET_DECIMALS;
        let store = env.storage().instance();
        store.set(&Key::Rules, &rules);
        store.set(&Key::Decimals, &decimals);
        store.set(&Key::Reserved, &0i128);
        Ok(())
    }

    pub fn rules(env: Env) -> Rules {
        rules(&env)
    }

    /// What cover on this invoice would pay out at most, and cost now.
    pub fn quote(env: Env, key: BytesN<32>) -> Result<Quote, Error> {
        let r = rules(&env);
        let inv = invoice(&env, &r.registry, &key)?;
        if !matches!(inv.status, PLEDGED | PARTIALLY_PAID) {
            return Err(Error::NotOpen);
        }
        Ok(price(&env, &r, &inv))
    }

    /// Buys cover for the holder of a financed invoice. The holder pays the
    /// premium, at most `max_premium`.
    pub fn buy(
        env: Env,
        holder: Address,
        key: BytesN<32>,
        max_premium: i128,
    ) -> Result<Cover, Error> {
        holder.require_auth();
        let r = rules(&env);
        if Self::cover(env.clone(), key.clone()).is_some() {
            return Err(Error::AlreadyCovered);
        }
        let inv = invoice(&env, &r.registry, &key)?;
        if !matches!(inv.status, PLEDGED | PARTIALLY_PAID) {
            return Err(Error::NotOpen);
        }
        if inv.owner.as_ref() != Some(&holder) {
            return Err(Error::NotHolder);
        }
        if inv.token.as_ref() != Some(&r.asset) {
            return Err(Error::WrongToken);
        }
        let now = env.ledger().timestamp();
        if now >= inv.due {
            return Err(Error::AlreadyDue);
        }
        if inv.due - now > r.max_term_days as u64 * DAY {
            return Err(Error::TermTooLong);
        }
        let q = price(&env, &r, &inv);
        if q.premium <= 0 || q.covered <= 0 {
            return Err(Error::BadAmount);
        }
        if q.premium > max_premium {
            return Err(Error::PriceMoved);
        }
        let reserved = reserved(&env) + q.covered;
        let cash_after = cash(&env) + q.premium;
        if reserved > cash_after * r.max_reserve_bps as i128 / MAX_BPS as i128 {
            return Err(Error::PoolFull);
        }
        asset(&env).transfer(&holder, env.current_contract_address(), &q.premium);
        env.storage().instance().set(&Key::Reserved, &reserved);
        let cover = Cover {
            key: key.clone(),
            holder: holder.clone(),
            covered: q.covered,
            premium: q.premium,
            rate_bps: q.rate_bps,
            due: inv.due,
            state: State::Open,
            paid_out: 0,
        };
        save(&env, &cover);
        ledger::bump_instance(&env);
        Covered {
            key,
            holder,
            covered: q.covered,
            premium: q.premium,
            rate_bps: q.rate_bps,
        }
        .publish(&env);
        Ok(cover)
    }

    /// Pays the holder of an invoice still unpaid after the wait, and takes
    /// the invoice over in the register in the same transaction.
    pub fn claim(env: Env, holder: Address, key: BytesN<32>) -> Result<i128, Error> {
        holder.require_auth();
        let r = rules(&env);
        let mut cover = open_cover(&env, &key)?;
        if cover.holder != holder {
            return Err(Error::NotHolder);
        }
        let inv = invoice(&env, &r.registry, &key)?;
        if !matches!(inv.status, PLEDGED | PARTIALLY_PAID) {
            return Err(Error::NotOpen);
        }
        if inv.owner.as_ref() != Some(&holder) {
            return Err(Error::NotHolder);
        }
        if env.ledger().timestamp() <= cover.due.saturating_add(r.wait) {
            return Err(Error::TooEarly);
        }
        let me = env.current_contract_address();
        let payout =
            ((inv.owed - inv.paid) * r.cover_bps as i128 / MAX_BPS as i128).min(cover.covered);
        RegisterClient::new(&env, &r.registry).transfer_pledge(&holder, &key, &me);
        env.storage()
            .instance()
            .set(&Key::Reserved, &(reserved(&env) - cover.covered));
        cover.state = State::Claimed;
        cover.paid_out = payout;
        save(&env, &cover);
        asset(&env).transfer(&me, &holder, &payout);
        ledger::bump_instance(&env);
        Claimed {
            key,
            holder,
            paid_out: payout,
        }
        .publish(&env);
        Ok(payout)
    }

    /// Ends open cover once the invoice is paid, closed or disputed, or the
    /// holder no longer holds it, and frees the money set aside. Anyone may
    /// call it.
    pub fn end(env: Env, key: BytesN<32>) -> Result<(), Error> {
        let r = rules(&env);
        let mut cover = open_cover(&env, &key)?;
        let inv = invoice(&env, &r.registry, &key)?;
        let open = matches!(inv.status, PLEDGED | PARTIALLY_PAID);
        if open && inv.owner.as_ref() == Some(&cover.holder) {
            return Err(Error::StillOpen);
        }
        env.storage()
            .instance()
            .set(&Key::Reserved, &(reserved(&env) - cover.covered));
        cover.state = State::Ended;
        save(&env, &cover);
        ledger::bump_instance(&env);
        Ended { key }.publish(&env);
        Ok(())
    }

    pub fn cover(env: Env, key: BytesN<32>) -> Option<Cover> {
        let k = Key::Cover(key);
        let c = env.storage().persistent().get(&k);
        if c.is_some() {
            env.storage().persistent().extend_ttl(&k, THRESHOLD, BUMP);
        }
        c
    }

    /// Money set aside for open cover.
    pub fn reserved(env: Env) -> i128 {
        reserved(&env)
    }

    // --- Underwriters, in the shape of SEP-56 ---

    pub fn asset(env: Env) -> Address {
        rules(&env).asset
    }

    /// Money on hand. Claimed invoices count as nothing until the buyer pays.
    pub fn total_assets(env: Env) -> i128 {
        cash(&env)
    }

    pub fn convert_to_shares(env: Env, assets: i128) -> i128 {
        to_shares(&env, assets, cash(&env))
    }

    pub fn convert_to_assets(env: Env, shares: i128) -> i128 {
        to_assets(&env, shares, cash(&env))
    }

    /// The owner's shares, or as many as the money not set aside can pay.
    pub fn max_redeem(env: Env, owner: Address) -> i128 {
        let free = (cash(&env) - reserved(&env)).max(0);
        ledger::balance(&env, &owner).min(to_shares(&env, free, cash(&env)))
    }

    pub fn deposit(
        env: Env,
        from: Address,
        assets: i128,
        receiver: Address,
    ) -> Result<i128, Error> {
        from.require_auth();
        if assets <= 0 {
            return Err(Error::BadAmount);
        }
        let shares = to_shares(&env, assets, cash(&env));
        if shares <= 0 {
            return Err(Error::ZeroShares);
        }
        asset(&env).transfer(&from, env.current_contract_address(), &assets);
        ledger::mint(&env, &receiver, shares);
        ledger::bump_instance(&env);
        Deposit {
            from,
            receiver,
            assets,
            shares,
        }
        .publish(&env);
        Ok(shares)
    }

    /// Burns the owner's shares and pays their value from money not set aside
    /// for open cover.
    pub fn redeem(
        env: Env,
        shares: i128,
        receiver: Address,
        owner: Address,
    ) -> Result<i128, Error> {
        owner.require_auth();
        if shares <= 0 {
            return Err(Error::BadAmount);
        }
        if ledger::balance(&env, &owner) < shares {
            return Err(Error::InsufficientBalance);
        }
        let cash = cash(&env);
        let assets = to_assets(&env, shares, cash);
        if assets > cash - reserved(&env) {
            return Err(Error::NotEnoughFree);
        }
        ledger::burn_unchecked(&env, &owner, shares);
        asset(&env).transfer(&env.current_contract_address(), &receiver, &assets);
        ledger::bump_instance(&env);
        Withdraw {
            owner,
            receiver,
            assets,
            shares,
        }
        .publish(&env);
        Ok(assets)
    }
}

#[contractimpl]
impl TokenInterface for CoverPool {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        ledger::allowance(&env, &from, &spender)
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        ledger::approve(&env, &from, &spender, amount, live_until_ledger);
        ledger::bump_instance(&env);
    }

    fn balance(env: Env, id: Address) -> i128 {
        ledger::balance(&env, &id)
    }

    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        ledger::transfer(&env, &from, &to, amount);
        ledger::bump_instance(&env);
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        ledger::transfer_from(&env, &spender, &from, &to, amount);
        ledger::bump_instance(&env);
    }

    fn burn(env: Env, from: Address, amount: i128) {
        ledger::burn(&env, &from, amount);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        ledger::burn_from(&env, &spender, &from, amount);
    }

    fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&Key::Decimals).unwrap()
    }

    fn name(env: Env) -> String {
        String::from_str(&env, "Invoice cover pool share")
    }

    fn symbol(env: Env) -> String {
        String::from_str(&env, "PCOVER")
    }
}

fn rules(env: &Env) -> Rules {
    env.storage().instance().get(&Key::Rules).unwrap()
}

fn reserved(env: &Env) -> i128 {
    env.storage().instance().get(&Key::Reserved).unwrap_or(0)
}

fn asset(env: &Env) -> TokenClient<'_> {
    TokenClient::new(env, &rules(env).asset)
}

fn cash(env: &Env) -> i128 {
    asset(env).balance(&env.current_contract_address())
}

fn save(env: &Env, cover: &Cover) {
    let k = Key::Cover(cover.key.clone());
    env.storage().persistent().set(&k, cover);
    env.storage().persistent().extend_ttl(&k, THRESHOLD, BUMP);
}

fn open_cover(env: &Env, key: &BytesN<32>) -> Result<Cover, Error> {
    match CoverPool::cover(env.clone(), key.clone()) {
        Some(c) if c.state == State::Open => Ok(c),
        _ => Err(Error::NoCover),
    }
}

/// The rate falls by the credit for each invoice paid by its due date and
/// rises by the charge for each one seen overdue or disputed, within the
/// floor and the ceiling.
pub fn rate_bps(r: &Rules, h: &History) -> u32 {
    let up = (h.overdue + h.disputed) as i64 * r.late_charge_bps as i64;
    let down = h.paid_by_due as i64 * r.on_time_credit_bps as i64;
    (r.base_rate_bps as i64 + up - down).clamp(r.min_rate_bps as i64, r.max_rate_bps as i64) as u32
}

fn price(env: &Env, r: &Rules, inv: &Invoice) -> Quote {
    let history =
        PassportClient::new(env, &r.passport).history(&Subject::Buyer(inv.buyer_ref.clone()));
    let rate = rate_bps(r, &history);
    let covered = (inv.owed - inv.paid) * r.cover_bps as i128 / MAX_BPS as i128;
    // Rounded up, so the pool never undercharges.
    let premium = (covered * rate as i128 + MAX_BPS as i128 - 1) / MAX_BPS as i128;
    Quote {
        covered,
        premium,
        rate_bps: rate,
        history,
    }
}

fn field<T: TryFromVal<Env, Val>>(env: &Env, m: &Map<Symbol, Val>, name: &str) -> T {
    let v = m.get(Symbol::new(env, name)).expect("missing field");
    T::try_from_val(env, &v).unwrap_or_else(|_| panic!("bad field"))
}

fn invoice(env: &Env, registry: &Address, key: &BytesN<32>) -> Result<Invoice, Error> {
    let m = RegisterClient::new(env, registry)
        .record(key)
        .ok_or(Error::NotFound)?;
    Ok(Invoice {
        status: field(env, &m, "status"),
        owner: field(env, &m, "owner"),
        token: field(env, &m, "token"),
        owed: field(env, &m, "owed"),
        paid: field(env, &m, "paid"),
        due: field(env, &m, "due"),
        buyer_ref: field(env, &m, "buyer_ref"),
    })
}

fn to_shares(env: &Env, assets: i128, total: i128) -> i128 {
    assets * (ledger::supply(env) + VIRTUAL_SHARES) / (total + VIRTUAL_ASSETS)
}

fn to_assets(env: &Env, shares: i128, total: i128) -> i128 {
    shares * (total + VIRTUAL_ASSETS) / (ledger::supply(env) + VIRTUAL_SHARES)
}
