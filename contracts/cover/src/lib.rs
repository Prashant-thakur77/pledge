//! # Cover pool
//!
//! Trade-credit cover for invoices financed through the register, paid from a
//! pool that underwriters fund. The pool is itself a SEP-41 token: shares are
//! minted on deposit and burned on redemption, as in the vault.
//!
//! Whoever holds a financed invoice can [`buy`](CoverPool::buy) cover until
//! shortly before it falls due. The premium rate is set by the rules fixed when
//! the pool was made and by the buyer's history in the passport: each invoice
//! the buyer paid by its due date lowers it, each one seen overdue raises it,
//! between a floor and a ceiling. A buyer that nobody can look up costs the
//! ceiling. One that owes on an overdue invoice right now gets no cover.
//!
//! If the invoice is still unpaid `wait` seconds after its due date, the
//! holder can [`claim`](CoverPool::claim). In the same transaction the pool
//! pays the covered share of the advance that has not come back and takes the
//! invoice over in the register, so anything the buyer pays later comes to the
//! pool. A disputed invoice cannot be claimed: a dispute is about the goods,
//! not about the buyer's ability to pay. Its cover waits for the decision.
//!
//! # What keeps a cheat from emptying the pool
//!
//! - The pool covers the advance that the register recorded, never the amount
//!   written on the invoice.
//! - It takes only invoices with a government signature, so every seller is a
//!   registered company that declared the sale to its tax office.
//! - One seller, or one buyer, can cost the pool at most `max_party`, and at
//!   most `max_party_bps` of its money. Claims it has paid count until the
//!   buyer pays them back, for good if it never does.
//! - A foreign buyer, or one that a private registration hides, has no record
//!   to look up and cannot dispute in the register. Cover on it costs the
//!   ceiling, and all such buyers share one limit.
//!
//! One company can still take that much: it can finance its own invoice from a
//! second account and claim when its buyer does not pay. It leaves a signed
//! tax declaration behind, and can never do it again.
//!
//! # Underwriters
//!
//! They can take out only money that open cover does not need. A share is worth
//! less to someone leaving than it costs someone arriving:
//!
//! - arriving, it costs its part of the premiums not yet earned and of all that
//!   buyers still owe the pool on claims it paid. So nobody can pay such a debt
//!   and take the money back as an underwriter;
//! - leaving, it gives up the premiums on open cover, and the whole of any
//!   cover that falls due within `closing` seconds or is overdue.
//!
//! An underwriter who hears bad news about a buyer earlier than that can still
//! leave before the others.
#![no_std]

use pledge_kit::{
    register::{self, Invoice, RegisterClient, Status, GOV_SIGNED},
    shares, token as ledger,
};
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    token::TokenClient, token::TokenInterface, Address, BytesN, Env, MuxedAddress, String, Val,
    Vec,
};

const DAY: u64 = 86_400;
const MAX_BPS: u32 = 10_000;
/// A debt to the pool this long after its due date no longer counts for people
/// who arrive. It still belongs to the pool.
pub const FORGET: u64 = 365 * DAY;
/// About one day of ledgers.
const LEDGER_DAY: u32 = 17_280;
const BUMP: u32 = 120 * LEDGER_DAY;
const THRESHOLD: u32 = BUMP - LEDGER_DAY;

/// The pool reads every open cover to price a share, so there is a limit. The
/// second half of the places is only for cover of a fair size, so that nobody
/// can close the pool with crumbs.
pub const MAX_OPEN: u32 = 64;
const FEW: u32 = MAX_OPEN / 2;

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
    /// The invoice is due, or falls due too soon.
    AlreadyDue = 7,
    /// The invoice falls due later than the rules allow.
    TermTooLong = 8,
    /// The invoice already has cover from this pool.
    AlreadyCovered = 9,
    /// The premium or the price of a share is worse than the caller agreed to.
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
    /// The invoice has no government signature.
    LevelTooLow = 18,
    /// The invoice was checked with a demonstration key.
    TestKey = 19,
    /// This buyer or this seller would cost the pool more than the rules allow.
    PartyLimit = 20,
    /// The pool has as many open covers as it can price.
    Full = 21,
    /// The advance has already come back.
    NothingLost = 22,
    /// The cover is smaller than the rules allow, or than a pool with few places
    /// left takes.
    TooSmall = 23,
    /// This buyer has an overdue invoice that nobody has seen paid.
    BuyerLate = 24,
    /// The advance is too small a share of what the buyer owes.
    AdvanceTooLow = 25,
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
    /// Accept invoices signed with demonstration keys, as on testnet.
    pub allow_test_keys: bool,
    /// Share of the outstanding advance that a claim pays, in basis points.
    pub cover_bps: u32,
    /// Smallest advance accepted, in basis points of what the buyer owes. The
    /// pool counts that debt once it has paid a claim, so it must not be far
    /// from the money at risk.
    pub min_advance_bps: u32,
    /// Premium for a buyer with no history, in basis points of the cover.
    pub base_rate_bps: u32,
    pub min_rate_bps: u32,
    pub max_rate_bps: u32,
    /// Taken off the rate for each invoice the buyer paid by its due date.
    pub on_time_credit_bps: u32,
    /// Added for each invoice seen overdue.
    pub late_charge_bps: u32,
    /// Seconds before the due date from which no cover is sold, and leaving
    /// underwriters give up all of it.
    pub closing: u64,
    /// Seconds after the due date before a claim is allowed.
    pub wait: u64,
    /// Seconds after that before anyone may end cover nobody claimed. A
    /// dispute can last 30 days, so it should be well over that.
    pub claim_window: u64,
    /// Latest due date accepted, in days from buying cover.
    pub max_term_days: u32,
    /// Most of the pool that can be set aside for open cover, in basis points.
    pub max_reserve_bps: u32,
    /// Most of the pool that one buyer, or one seller, can cost it, in basis
    /// points.
    pub max_party_bps: u32,
    /// The same as an amount. A deposit that leaves again cannot raise it.
    pub max_party: i128,
    /// All buyers that nobody can look up, foreign or hidden, may together
    /// cost the pool as much as this many buyers.
    pub unnamed_parties: u32,
    /// Smallest cover sold, so that nobody can fill the pool with crumbs.
    pub min_cover: i128,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum State {
    Open = 0,
    /// Paid out; the pool now holds the invoice.
    Claimed = 1,
    /// The invoice was paid or closed, the holder sold it, or nobody claimed.
    Ended = 2,
    /// The buyer paid the pool after the claim.
    Recovered = 3,
}

/// Cover on one invoice.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cover {
    pub key: BytesN<32>,
    pub holder: Address,
    /// All zeros for a buyer that nobody can look up.
    pub buyer_ref: BytesN<32>,
    pub seller: Address,
    /// Most a claim can pay.
    pub covered: i128,
    pub premium: i128,
    pub rate_bps: u32,
    /// Unix seconds.
    pub due: u64,
    pub state: State,
    /// What the claim paid.
    pub paid_out: i128,
    /// What the buyer still owed the pool when someone last looked.
    pub owing: i128,
}

/// What the pool may still have to pay on one invoice.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Promise {
    pub key: BytesN<32>,
    pub due: u64,
    pub covered: i128,
    pub premium: i128,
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
    pub late_now: u32,
    pub disputed: u32,
    pub closed_elsewhere: u32,
    pub test_keys: u32,
    pub first: u64,
    pub last: u64,
}

#[contractclient(name = "PassportClient")]
pub trait PassportReader {
    fn history(env: Env, subject: Subject) -> History;
    fn names_buyer(env: Env, buyer_ref: BytesN<32>) -> bool;
    fn observe(env: Env, key: BytesN<32>) -> Val;
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Rules,
    Decimals,
    /// Every open cover.
    Open,
    /// What buyers owe the pool on claims it paid.
    Owing,
    Cover(BytesN<32>),
    /// What a buyer or a seller could cost the pool, or has cost it.
    Exposure(Subject),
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
    pub state: State,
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
            && (1..=MAX_BPS).contains(&rules.max_party_bps)
            && (1..=MAX_BPS).contains(&rules.min_advance_bps)
            && rules.max_party > 0
            && rules.unnamed_parties > 0
            && rules.min_cover > 0
            && rules.max_term_days > 0;
        if !ok {
            return Err(Error::BadRules);
        }
        let decimals = TokenClient::new(&env, &rules.asset).decimals() + shares::OFFSET_DECIMALS;
        let store = env.storage().instance();
        store.set(&Key::Rules, &rules);
        store.set(&Key::Decimals, &decimals);
        store.set(&Key::Open, &Vec::<Promise>::new(&env));
        store.set(&Key::Owing, &0i128);
        Ok(())
    }

    pub fn rules(env: Env) -> Rules {
        rules(&env)
    }

    /// What cover on this invoice would pay out at most, and cost now.
    pub fn quote(env: Env, key: BytesN<32>) -> Result<Quote, Error> {
        let r = rules(&env);
        let inv = invoice(&env, &r.registry, &key)?;
        accept(&r, &inv)?;
        price(&env, &r, &inv)
    }

    /// Buys cover for the holder of a financed invoice. The holder pays the
    /// premium, at most `max_premium`. The passport takes note of the invoice,
    /// so its payment will count.
    pub fn buy(
        env: Env,
        holder: Address,
        key: BytesN<32>,
        max_premium: i128,
    ) -> Result<Cover, Error> {
        holder.require_auth();
        let r = rules(&env);
        let before = Self::cover(env.clone(), key.clone());
        if before.is_some_and(|c| c.state != State::Ended) {
            return Err(Error::AlreadyCovered);
        }
        let inv = invoice(&env, &r.registry, &key)?;
        accept(&r, &inv)?;
        if inv.owner.as_ref() != Some(&holder) {
            return Err(Error::NotHolder);
        }
        if inv.token.as_ref() != Some(&r.asset) {
            return Err(Error::WrongToken);
        }
        let now = env.ledger().timestamp();
        if now.saturating_add(r.closing) >= inv.due {
            return Err(Error::AlreadyDue);
        }
        if inv.due - now > r.max_term_days as u64 * DAY {
            return Err(Error::TermTooLong);
        }
        let passport = PassportClient::new(&env, &r.passport);
        passport.observe(&key);
        let q = price(&env, &r, &inv)?;
        if q.premium > max_premium {
            return Err(Error::PriceMoved);
        }
        let mut open = open(&env);
        if open.len() >= MAX_OPEN {
            return Err(Error::Full);
        }
        let cash_after = cash(&env) + q.premium;
        let reserve = share(cash_after, r.max_reserve_bps);
        let fair = match open.len() {
            0..FEW => 0,
            _ => reserve / MAX_OPEN as i128,
        };
        if q.covered < r.min_cover.max(fair) {
            return Err(Error::TooSmall);
        }
        if reserved(&open) + q.covered > reserve {
            return Err(Error::PoolFull);
        }
        let most = share(cash_after, r.max_party_bps).min(r.max_party);
        let seller = add_exposure(&env, &Subject::Seller(inv.seller.clone()), q.covered);
        // Buyers that nobody can look up have no history to lose and cannot
        // dispute, so they count together.
        let (buyer_ref, buyers) = match passport.names_buyer(&inv.buyer_ref) {
            true => (inv.buyer_ref, 1),
            false => (BytesN::from_array(&env, &[0; 32]), r.unnamed_parties),
        };
        let buyer = add_exposure(&env, &Subject::Buyer(buyer_ref.clone()), q.covered);
        if seller > most || buyer > most.saturating_mul(buyers as i128) {
            return Err(Error::PartyLimit);
        }
        asset(&env).transfer(&holder, env.current_contract_address(), &q.premium);
        open.push_back(Promise {
            key: key.clone(),
            due: inv.due,
            covered: q.covered,
            premium: q.premium,
        });
        env.storage().instance().set(&Key::Open, &open);
        let cover = Cover {
            key: key.clone(),
            holder: holder.clone(),
            buyer_ref,
            seller: inv.seller,
            covered: q.covered,
            premium: q.premium,
            rate_bps: q.rate_bps,
            due: inv.due,
            state: State::Open,
            paid_out: 0,
            owing: 0,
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
        if !inv.status.is_open() {
            return Err(Error::NotOpen);
        }
        if inv.owner.as_ref() != Some(&holder) {
            return Err(Error::NotHolder);
        }
        if env.ledger().timestamp() <= cover.due.saturating_add(r.wait) {
            return Err(Error::TooEarly);
        }
        let me = env.current_contract_address();
        let payout = share(inv.advance - inv.paid, r.cover_bps).min(cover.covered);
        if payout <= 0 {
            return Err(Error::NothingLost);
        }
        RegisterClient::new(&env, &r.registry).transfer_pledge(&holder, &key, &me);
        close(&env, &key);
        // What was paid out stays on both parties until the buyer pays it back.
        free_parties(&env, &cover, cover.covered - payout);
        cover.state = State::Claimed;
        cover.paid_out = payout;
        expect(&env, &mut cover, inv.owed - inv.paid);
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

    /// Ends cover that is no longer needed: the invoice is paid or closed, the
    /// holder no longer holds it, or nobody claimed in time. After a claim, it
    /// records what the buyer has paid the pool since. Anyone may call it.
    pub fn end(env: Env, key: BytesN<32>) -> Result<(), Error> {
        let r = rules(&env);
        let mut cover = Self::cover(env.clone(), key.clone()).ok_or(Error::NoCover)?;
        let inv = invoice(&env, &r.registry, &key)?;
        match cover.state {
            State::Open => {
                let last = cover
                    .due
                    .saturating_add(r.wait)
                    .saturating_add(r.claim_window);
                let unclaimed = inv.status.is_open() && env.ledger().timestamp() > last;
                let held = !inv.status.is_closed() && inv.owner.as_ref() == Some(&cover.holder);
                if held && !unclaimed {
                    return Err(Error::StillOpen);
                }
                close(&env, &key);
                free_parties(&env, &cover, cover.covered);
                cover.state = State::Ended;
            }
            State::Claimed => {
                let hopeless = env.ledger().timestamp() > cover.due.saturating_add(FORGET);
                let left = if inv.status.is_closed() || hopeless {
                    0
                } else {
                    inv.owed - inv.paid
                };
                if inv.status == Status::Paid {
                    free_parties(&env, &cover, cover.paid_out);
                    cover.state = State::Recovered;
                } else if left == cover.owing {
                    return Err(Error::StillOpen);
                }
                expect(&env, &mut cover, left);
            }
            State::Ended | State::Recovered => return Err(Error::NoCover),
        }
        save(&env, &cover);
        ledger::bump_instance(&env);
        Ended {
            key,
            state: cover.state,
        }
        .publish(&env);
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
        reserved(&open(&env))
    }

    /// Every open cover.
    pub fn promises(env: Env) -> Vec<Promise> {
        open(&env)
    }

    /// What a buyer or a seller could cost the pool, or has cost it and not
    /// paid back.
    pub fn exposure(env: Env, party: Subject) -> i128 {
        exposure(&env, &party)
    }

    // --- Underwriters, in the shape of SEP-56 ---

    pub fn asset(env: Env) -> Address {
        rules(&env).asset
    }

    /// Money on hand.
    pub fn total_assets(env: Env) -> i128 {
        cash(&env)
    }

    /// Money on hand and all that buyers still owe the pool on claims it paid.
    /// This is what a deposit is priced at.
    pub fn assets_if_all_paid(env: Env) -> i128 {
        cash(&env) + owing(&env)
    }

    /// Money on hand, less premiums on open cover and less the whole of any
    /// cover that is overdue or falls due soon. This is what a redemption is
    /// priced at.
    pub fn earned_assets(env: Env) -> i128 {
        earned(&env, &rules(&env), &open(&env), cash(&env))
    }

    pub fn convert_to_shares(env: Env, assets: i128) -> i128 {
        shares::for_assets(&env, assets, Self::assets_if_all_paid(env.clone()))
    }

    pub fn convert_to_assets(env: Env, shares: i128) -> i128 {
        shares::to_assets(&env, shares, Self::earned_assets(env.clone()))
    }

    pub fn preview_deposit(env: Env, assets: i128) -> i128 {
        Self::convert_to_shares(env, assets)
    }

    pub fn preview_redeem(env: Env, shares: i128) -> i128 {
        Self::convert_to_assets(env, shares)
    }

    /// The owner's shares, or as many as the free money can pay.
    pub fn max_redeem(env: Env, owner: Address) -> i128 {
        let (r, open, cash) = (rules(&env), open(&env), cash(&env));
        let earned = earned(&env, &r, &open, cash);
        let payable = shares::for_assets(&env, free(&r, &open, cash), earned);
        ledger::balance(&env, &owner).min(payable)
    }

    /// Takes `assets` from `from` and mints at least `min_shares` to
    /// `receiver`, or does nothing.
    pub fn deposit(
        env: Env,
        from: Address,
        assets: i128,
        receiver: Address,
        min_shares: i128,
    ) -> Result<i128, Error> {
        from.require_auth();
        if assets <= 0 {
            return Err(Error::BadAmount);
        }
        let shares = Self::convert_to_shares(env.clone(), assets);
        if shares <= 0 {
            return Err(Error::ZeroShares);
        }
        if shares < min_shares {
            return Err(Error::PriceMoved);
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

    /// Burns the owner's shares and pays their value, at least `min_assets`,
    /// from money that open cover does not need.
    pub fn redeem(
        env: Env,
        shares: i128,
        receiver: Address,
        owner: Address,
        min_assets: i128,
    ) -> Result<i128, Error> {
        owner.require_auth();
        if shares <= 0 {
            return Err(Error::BadAmount);
        }
        if ledger::balance(&env, &owner) < shares {
            return Err(Error::InsufficientBalance);
        }
        let (r, open, cash) = (rules(&env), open(&env), cash(&env));
        let assets = shares::to_assets(&env, shares, earned(&env, &r, &open, cash));
        if assets < min_assets {
            return Err(Error::PriceMoved);
        }
        if assets > free(&r, &open, cash) {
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

fn open(env: &Env) -> Vec<Promise> {
    env.storage().instance().get(&Key::Open).unwrap()
}

/// Takes an invoice off the list of open cover.
fn close(env: &Env, key: &BytesN<32>) {
    let mut open = open(env);
    if let Some(i) = open.iter().position(|p| p.key == *key) {
        open.remove(i as u32);
    }
    env.storage().instance().set(&Key::Open, &open);
}

fn reserved(open: &Vec<Promise>) -> i128 {
    open.iter().map(|p| p.covered).sum()
}

/// Money that may leave. What stays keeps the promised share behind the cover
/// that is open.
fn free(r: &Rules, open: &Vec<Promise>, cash: i128) -> i128 {
    let bps = r.max_reserve_bps as i128;
    let needed = (reserved(open) * MAX_BPS as i128 + bps - 1) / bps;
    (cash - needed).max(0)
}

fn earned(env: &Env, r: &Rules, open: &Vec<Promise>, cash: i128) -> i128 {
    let soon = env.ledger().timestamp().saturating_add(r.closing);
    let held = |p: Promise| {
        if soon < p.due {
            return p.premium;
        }
        match register::invoice(env, &r.registry, &p.key) {
            Some(inv) if inv.status.is_closed() => 0,
            _ => p.covered,
        }
    };
    (cash - open.iter().map(held).sum::<i128>()).max(0)
}

fn owing(env: &Env) -> i128 {
    env.storage().instance().get(&Key::Owing).unwrap()
}

/// Notes what the buyer of a claimed invoice still owes. The caller saves the
/// cover.
fn expect(env: &Env, cover: &mut Cover, left: i128) {
    let total = owing(env) - cover.owing + left;
    env.storage().instance().set(&Key::Owing, &total);
    cover.owing = left;
}

fn share(of: i128, bps: u32) -> i128 {
    of * bps as i128 / MAX_BPS as i128
}

fn exposure(env: &Env, party: &Subject) -> i128 {
    let k = Key::Exposure(party.clone());
    env.storage().persistent().get(&k).unwrap_or(0)
}

/// Returns the new total.
fn add_exposure(env: &Env, party: &Subject, amount: i128) -> i128 {
    let k = Key::Exposure(party.clone());
    let total = exposure(env, party) + amount;
    env.storage().persistent().set(&k, &total);
    env.storage().persistent().extend_ttl(&k, THRESHOLD, BUMP);
    total
}

fn free_parties(env: &Env, cover: &Cover, amount: i128) {
    add_exposure(env, &Subject::Buyer(cover.buyer_ref.clone()), -amount);
    add_exposure(env, &Subject::Seller(cover.seller.clone()), -amount);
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
/// rises by the charge for each one seen overdue, within the floor and the
/// ceiling. Disputes do not count: the pool pays nothing on them.
pub fn rate_bps(r: &Rules, h: &History) -> u32 {
    let up = h.overdue as i64 * r.late_charge_bps as i64;
    let down = h.paid_by_due as i64 * r.on_time_credit_bps as i64;
    (r.base_rate_bps as i64 + up - down).clamp(r.min_rate_bps as i64, r.max_rate_bps as i64) as u32
}

/// Whether the pool covers this kind of invoice at all.
fn accept(r: &Rules, inv: &Invoice) -> Result<(), Error> {
    if !inv.status.is_open() {
        return Err(Error::NotOpen);
    }
    if inv.level < GOV_SIGNED {
        return Err(Error::LevelTooLow);
    }
    if inv.test_key && !r.allow_test_keys {
        return Err(Error::TestKey);
    }
    if inv.advance * (MAX_BPS as i128) < inv.owed * r.min_advance_bps as i128 {
        return Err(Error::AdvanceTooLow);
    }
    Ok(())
}

fn price(env: &Env, r: &Rules, inv: &Invoice) -> Result<Quote, Error> {
    let passport = PassportClient::new(env, &r.passport);
    let history = passport.history(&Subject::Buyer(inv.buyer_ref.clone()));
    if history.late_now > 0 {
        return Err(Error::BuyerLate);
    }
    let rate = if passport.names_buyer(&inv.buyer_ref) {
        rate_bps(r, &history)
    } else {
        r.max_rate_bps
    };
    // The money the financier has out, not the amount written on the invoice.
    let covered = share(inv.advance - inv.paid, r.cover_bps);
    if covered <= 0 {
        return Err(Error::NothingLost);
    }
    // Rounded up, so the pool never undercharges.
    let premium = (covered * rate as i128 + MAX_BPS as i128 - 1) / MAX_BPS as i128;
    Ok(Quote {
        covered,
        premium,
        rate_bps: rate,
        history,
    })
}

fn invoice(env: &Env, registry: &Address, key: &BytesN<32>) -> Result<Invoice, Error> {
    register::invoice(env, registry, key).ok_or(Error::NotFound)
}
