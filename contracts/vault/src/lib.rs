//! # Invoice vault
//!
//! A pool of one asset whose depositors fund only invoices that meet a policy
//! fixed when the vault is made. The vault is itself a SEP-41 token: shares
//! are minted on deposit and burned on redemption, in the shape of SEP-56.
//!
//! A seller offers an invoice to the vault by naming it as the financier in
//! the register. Anyone can then call [`finance`](Vault::finance): the vault
//! checks the policy, takes the invoice in the register and pays the seller
//! the advance in one transaction. The buyer repays through the register,
//! which sends the money here because the vault owns the invoice.
//!
//! # Two prices
//!
//! What an open invoice is worth is a guess until the buyer pays, so the vault
//! uses a low guess for people who leave and a high one for people who arrive:
//!
//! - leaving, a position counts at the advance, or at what is still owed if
//!   that is less, and at nothing once it is disputed or more than 30 days
//!   late;
//! - arriving, it counts at everything the buyer still owes.
//!
//! So nobody gains by depositing just before a payment or the end of a
//! dispute. The difference stays with the depositors who stay.
//!
//! # Losses
//!
//! An invoice more than 30 days late can be written off by anyone, which frees
//! its place in the vault. The seller's limit keeps counting it, and money
//! that arrives later still belongs to the shares.
#![no_std]

use pledge_kit::{
    register::{self, Status},
    token as ledger,
};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient,
    token::TokenInterface, Address, BytesN, Env, MuxedAddress, String, Vec,
};

const DAY: u64 = 86_400;
const MAX_BPS: u32 = 10_000;
/// A position this late counts as nothing.
pub const GRACE: u64 = 30 * DAY;
pub const MAX_POSITIONS: u32 = 64;
/// Shares carry this many more decimals than the asset. With one virtual
/// unit of assets, an attacker who donates to an empty vault loses far more
/// than the next depositor does.
const OFFSET_DECIMALS: u32 = 3;
const VIRTUAL_SHARES: i128 = 1_000;
const VIRTUAL_ASSETS: i128 = 1;
/// About one day of ledgers.
const LEDGER_DAY: u32 = 17_280;
const BUMP: u32 = 120 * LEDGER_DAY;
const THRESHOLD: u32 = BUMP - LEDGER_DAY;
/// The level of a government-signed invoice.
pub const GOV_SIGNED: u32 = 3;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    BadPolicy = 1,
    /// Zero or negative.
    BadAmount = 2,
    /// The register has no such invoice.
    NotFound = 3,
    /// Someone already financed the invoice, or it is disputed or closed.
    NotOpen = 4,
    /// The seller has not offered the invoice to this vault.
    NotForVault = 5,
    /// The offer is in another asset.
    WrongToken = 6,
    LevelTooLow = 7,
    /// The invoice was checked with a demonstration key.
    TestKey = 8,
    /// The invoice falls due later than the policy allows.
    TermTooLong = 9,
    /// The invoice is already due.
    AlreadyDue = 10,
    /// The advance is a larger share of the debt than the policy allows.
    AdvanceTooHigh = 11,
    /// The seller would hold more of the vault than the policy allows.
    SellerLimit = 12,
    /// The vault holds as many open positions as it can value.
    Full = 13,
    /// Not enough money on hand.
    NotEnoughCash = 14,
    /// The invoice is still open.
    NotClosed = 15,
    /// The vault holds no position in this invoice.
    UnknownPosition = 16,
    /// The deposit is too small to buy one share unit.
    ZeroShares = 17,
    InsufficientBalance = 18,
    /// The advance is smaller than the policy allows.
    AdvanceTooSmall = 19,
}

/// Fixed when the vault is made.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Policy {
    pub registry: Address,
    /// The asset depositors bring and invoices are financed in.
    pub asset: Address,
    /// Weakest proof accepted; 3 is a government signature.
    pub min_level: u32,
    /// Smallest advance, so that nobody can fill the vault with crumbs.
    pub min_advance: i128,
    /// Largest advance, in basis points of what the buyer owes.
    pub max_advance_bps: u32,
    /// Largest share of total assets advanced to one seller, in basis points.
    pub max_seller_bps: u32,
    /// Latest due date accepted, in days from financing.
    pub max_term_days: u32,
    /// Accept invoices signed with demonstration keys, as on testnet.
    pub allow_test_keys: bool,
}

/// An invoice the vault financed and has not settled.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Position {
    pub key: BytesN<32>,
    pub seller: Address,
    pub advance: i128,
    pub owed: i128,
    /// Unix seconds.
    pub due: u64,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Policy,
    Positions,
    Decimals,
    /// What a seller's cancelled and written-off invoices cost the vault.
    Lost(Address),
    /// A position given up on, in case the buyer pays after all.
    WrittenOff(BytesN<32>),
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
pub struct Financed {
    #[topic]
    pub key: BytesN<32>,
    #[topic]
    pub seller: Address,
    pub advance: i128,
    pub owed: i128,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub key: BytesN<32>,
    /// `Pledged` or `PartiallyPaid` means that the vault wrote it off.
    pub status: Status,
}

#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    pub fn __constructor(env: Env, policy: Policy) -> Result<(), Error> {
        let ok = policy.min_level <= GOV_SIGNED
            && policy.min_advance > 0
            && (1..=MAX_BPS).contains(&policy.max_advance_bps)
            && (1..=MAX_BPS).contains(&policy.max_seller_bps)
            && policy.max_term_days > 0;
        if !ok {
            return Err(Error::BadPolicy);
        }
        let decimals = TokenClient::new(&env, &policy.asset).decimals() + OFFSET_DECIMALS;
        let store = env.storage().instance();
        store.set(&Key::Policy, &policy);
        store.set(&Key::Decimals, &decimals);
        store.set(&Key::Positions, &Vec::<Position>::new(&env));
        Ok(())
    }

    pub fn policy(env: Env) -> Policy {
        policy(&env)
    }

    // --- SEP-56 ---

    pub fn asset(env: Env) -> Address {
        policy(&env).asset
    }

    /// Money on hand plus the low value of open positions, which is what a
    /// redemption is priced at.
    pub fn total_assets(env: Env) -> i128 {
        total_assets(&env, &positions(&env), cash(&env), value)
    }

    /// Money on hand plus everything buyers still owe, which is what a deposit
    /// is priced at.
    pub fn assets_if_all_paid(env: Env) -> i128 {
        total_assets(&env, &positions(&env), cash(&env), if_paid)
    }

    pub fn convert_to_shares(env: Env, assets: i128) -> i128 {
        to_shares(&env, assets, Self::assets_if_all_paid(env.clone()))
    }

    pub fn convert_to_assets(env: Env, shares: i128) -> i128 {
        to_assets(&env, shares, Self::total_assets(env.clone()))
    }

    pub fn preview_deposit(env: Env, assets: i128) -> i128 {
        Self::convert_to_shares(env, assets)
    }

    pub fn preview_redeem(env: Env, shares: i128) -> i128 {
        Self::convert_to_assets(env, shares)
    }

    pub fn max_deposit(_env: Env, _receiver: Address) -> i128 {
        i128::MAX
    }

    /// The owner's shares, or as many as the money on hand can pay.
    pub fn max_redeem(env: Env, owner: Address) -> i128 {
        let cash = cash(&env);
        let total = total_assets(&env, &positions(&env), cash, value);
        let payable = to_shares(&env, cash, total);
        ledger::balance(&env, &owner).min(payable)
    }

    /// Takes `assets` from `from` and mints shares to `receiver`.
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
        let shares = Self::convert_to_shares(env.clone(), assets);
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

    /// Burns the owner's shares and pays their value to `receiver`, from the
    /// money on hand only.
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
        let assets = to_assets(
            &env,
            shares,
            total_assets(&env, &positions(&env), cash, value),
        );
        if assets > cash {
            return Err(Error::NotEnoughCash);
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

    // --- Financing ---

    /// Finances an invoice whose seller offered it to this vault, if it meets
    /// the policy. Anyone may call it. Pays the advance the seller asked for
    /// and returns it.
    pub fn finance(env: Env, key: BytesN<32>) -> Result<i128, Error> {
        let p = policy(&env);
        let me = env.current_contract_address();
        let mut open = positions(&env);
        if open.len() >= MAX_POSITIONS {
            return Err(Error::Full);
        }
        let r = register::invoice(&env, &p.registry, &key).ok_or(Error::NotFound)?;
        if r.status != Status::Registered {
            return Err(Error::NotOpen);
        }
        let offer = register::offer(&env, &p.registry, &key)
            .filter(|o| o.financier.as_ref() == Some(&me))
            .ok_or(Error::NotForVault)?;
        if offer.token != p.asset {
            return Err(Error::WrongToken);
        }
        if r.level < p.min_level {
            return Err(Error::LevelTooLow);
        }
        if r.test_key && !p.allow_test_keys {
            return Err(Error::TestKey);
        }
        let now = env.ledger().timestamp();
        if r.due <= now {
            return Err(Error::AlreadyDue);
        }
        if r.due - now > p.max_term_days as u64 * DAY {
            return Err(Error::TermTooLong);
        }
        let advance = offer.min_advance;
        if advance < p.min_advance {
            return Err(Error::AdvanceTooSmall);
        }
        let cash = cash(&env);
        if advance > cash {
            return Err(Error::NotEnoughCash);
        }
        let total = total_assets(&env, &open, cash, value);
        let held = exposure(&env, &open, &r.seller) + advance;
        if held * MAX_BPS as i128 > total * p.max_seller_bps as i128 {
            return Err(Error::SellerLimit);
        }

        // The register checks the offer again and fixes what is owed. A
        // refusal below undoes this lock with the rest of the call.
        let owed = register::lock(&env, &p.registry, &key, &me, advance, &p.asset, p.min_level);
        if advance * MAX_BPS as i128 > owed * p.max_advance_bps as i128 {
            return Err(Error::AdvanceTooHigh);
        }
        asset(&env).transfer(&me, &r.seller, &advance);
        open.push_back(Position {
            key: key.clone(),
            seller: r.seller.clone(),
            advance,
            owed,
            due: r.due,
        });
        env.storage().instance().set(&Key::Positions, &open);
        ledger::bump_instance(&env);
        Financed {
            key,
            seller: r.seller,
            advance,
            owed,
        }
        .publish(&env);
        Ok(advance)
    }

    /// Removes a position whose invoice is paid, cancelled or more than 30 days
    /// late. Called again for a late one that was paid in the end, it clears
    /// the seller's name. Anyone may call it.
    pub fn settle(env: Env, key: BytesN<32>) -> Result<(), Error> {
        let p = policy(&env);
        let mut open = positions(&env);
        let status = register::invoice(&env, &p.registry, &key)
            .ok_or(Error::NotFound)?
            .status;
        let written_off = Key::WrittenOff(key.clone());
        let store = env.storage().persistent();
        if let Some(i) = open.iter().position(|pos| pos.key == key) {
            let pos = open.get_unchecked(i as u32);
            let give_up = status.is_open() && is_late(&env, &pos);
            if !status.is_closed() && !give_up {
                return Err(Error::NotClosed);
            }
            if status != Status::Paid {
                add_lost(&env, &pos.seller, pos.advance);
            }
            if give_up {
                store.set(&written_off, &pos);
                store.extend_ttl(&written_off, THRESHOLD, BUMP);
            }
            open.remove(i as u32);
            env.storage().instance().set(&Key::Positions, &open);
        } else {
            let pos: Position = store.get(&written_off).ok_or(Error::UnknownPosition)?;
            if status != Status::Paid {
                return Err(Error::NotClosed);
            }
            add_lost(&env, &pos.seller, -pos.advance);
            store.remove(&written_off);
        }
        ledger::bump_instance(&env);
        Settled { key, status }.publish(&env);
        Ok(())
    }

    pub fn positions(env: Env) -> Vec<Position> {
        positions(&env)
    }

    /// Advances to `seller` in open positions, and those it never repaid.
    pub fn exposure(env: Env, seller: Address) -> i128 {
        exposure(&env, &positions(&env), &seller)
    }

    /// The low value of a position now.
    pub fn value_of(env: Env, key: BytesN<32>) -> Result<i128, Error> {
        let pos = positions(&env)
            .iter()
            .find(|pos| pos.key == key)
            .ok_or(Error::UnknownPosition)?;
        Ok(value(&env, &policy(&env).registry, &pos))
    }
}

#[contractimpl]
impl TokenInterface for Vault {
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
        String::from_str(&env, "Invoice vault share")
    }

    fn symbol(env: Env) -> String {
        String::from_str(&env, "PVAULT")
    }
}

fn policy(env: &Env) -> Policy {
    env.storage().instance().get(&Key::Policy).unwrap()
}

fn positions(env: &Env) -> Vec<Position> {
    env.storage().instance().get(&Key::Positions).unwrap()
}

fn asset(env: &Env) -> TokenClient<'_> {
    TokenClient::new(env, &policy(env).asset)
}

fn cash(env: &Env) -> i128 {
    asset(env).balance(&env.current_contract_address())
}

fn exposure(env: &Env, open: &Vec<Position>, seller: &Address) -> i128 {
    open.iter()
        .filter(|p| p.seller == *seller)
        .map(|p| p.advance)
        .fold(lost(env, seller), |a, b| a + b)
}

fn lost(env: &Env, seller: &Address) -> i128 {
    let k = Key::Lost(seller.clone());
    env.storage().persistent().get(&k).unwrap_or(0)
}

fn add_lost(env: &Env, seller: &Address, amount: i128) {
    let k = Key::Lost(seller.clone());
    let store = env.storage().persistent();
    store.set(&k, &(lost(env, seller) + amount));
    store.extend_ttl(&k, THRESHOLD, BUMP);
}

fn is_late(env: &Env, pos: &Position) -> bool {
    env.ledger().timestamp() > pos.due.saturating_add(GRACE)
}

/// The low value: the advance, or what is still owed if less; nothing once
/// disputed or late. Closed invoices have already paid in cash.
fn value(env: &Env, registry: &Address, pos: &Position) -> i128 {
    match register::invoice(env, registry, &pos.key) {
        Some(r) if r.status.is_open() && !is_late(env, pos) => pos.advance.min(r.owed - r.paid),
        _ => 0,
    }
}

/// The high value: everything still owed, disputed or late or not.
fn if_paid(env: &Env, registry: &Address, pos: &Position) -> i128 {
    match register::invoice(env, registry, &pos.key) {
        Some(r) if !r.status.is_closed() => r.owed - r.paid,
        _ => 0,
    }
}

fn total_assets(
    env: &Env,
    open: &Vec<Position>,
    cash: i128,
    worth: fn(&Env, &Address, &Position) -> i128,
) -> i128 {
    let registry = policy(env).registry;
    open.iter()
        .map(|p| worth(env, &registry, &p))
        .fold(cash, |a, b| a + b)
}

fn to_shares(env: &Env, assets: i128, total: i128) -> i128 {
    assets * (ledger::supply(env) + VIRTUAL_SHARES) / (total + VIRTUAL_ASSETS)
}

fn to_assets(env: &Env, shares: i128, total: i128) -> i128 {
    shares * (total + VIRTUAL_ASSETS) / (ledger::supply(env) + VIRTUAL_SHARES)
}
