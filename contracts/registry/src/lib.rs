//! # PLEDGE
//!
//! One invoice, one financier. Every financier checks the same registry before
//! advancing money, so an invoice can be sold only once.
//!
//! The life of an invoice: a seller [`register`](Registry::register)s it with
//! evidence, [`ask`](Registry::ask)s for an advance, and a financier
//! [`pledge`](Registry::pledge)s, which records the new owner and pays the
//! seller in one transaction. The buyer then [`pay`](Registry::pay)s through
//! the registry, which forwards the money to whoever owns the invoice.
//!
//! The registry never holds funds. Its invariants are in `docs/invariants.md`.
#![no_std]

mod adapters;
mod errors;
mod events;
mod fx;
mod storage;
mod types;

pub use errors::Error;
pub use fx::{Asset, Oracle, OracleClient, PriceData};
pub use types::*;

use soroban_sdk::{
    contract, contractimpl, token::TokenClient, Address, Bytes, BytesN, ContractExecutable, Env,
    Symbol, Vec,
};
use storage::Kind;

const MAX_BPS: u32 = 10_000;
const MAX_TOKEN_DECIMALS: u32 = 18;
const DAY: u64 = 86_400;
/// No setting can shorten the wait before a proposal takes effect below this.
const MIN_TIMELOCK: u64 = 2 * DAY;
/// How long the arbiter has to decide a dispute.
const DISPUTE_PERIOD: u64 = 30 * DAY;
/// A proposal that nobody carries out in this time after its wait runs out.
const PROPOSAL_LIFE: u64 = 14 * DAY;

#[contract]
pub struct Registry;

#[contractimpl]
impl Registry {
    /// Government keys passed here take effect at once. Later ones wait for the
    /// timelock.
    pub fn __constructor(env: Env, config: Config, keys: Vec<GovKey>) -> Result<(), Error> {
        check_config(&config)?;
        storage::set_config(&env, &config);
        for key in keys.iter() {
            check_key(&key)?;
            storage::set_gov_key(&env, &key);
        }
        Ok(())
    }

    // --- Registering invoices ---

    /// Adds an invoice. `due` is the seller's statement of when it falls due.
    ///
    /// An issuer named in the document must be bound to `seller`, so nobody can
    /// register, and thereby block, someone else's invoice.
    pub fn register(
        env: Env,
        seller: Address,
        evidence: Evidence,
        due: u64,
    ) -> Result<BytesN<32>, Error> {
        seller.require_auth();
        let config = storage::config(&env);
        let d = adapters::derive(&env, &config, &seller, &evidence)?;
        if let Some(id) = &d.seller_ref {
            if storage::bound(&env, d.jurisdiction, id) != Some(seller.clone()) {
                return Err(Error::SellerNotBound);
            }
        }
        insert(&env, d, seller, due)
    }

    /// The buyer confirms a debt, which registers it for the seller.
    pub fn ack(env: Env, buyer: Address, claim: AckClaim) -> Result<BytesN<32>, Error> {
        buyer.require_auth();
        let d = adapters::buyer_ack::derive(&env, &buyer, &claim);
        insert(&env, d, claim.seller, claim.due)
    }

    /// Checks evidence without storing anything. Meant for simulation.
    pub fn inspect(env: Env, seller: Address, evidence: Evidence) -> Result<Derived, Error> {
        adapters::derive(&env, &storage::config(&env), &seller, &evidence)
    }

    /// Links an account to a hashed tax identifier. The binder and the account
    /// must both sign.
    pub fn bind(
        env: Env,
        account: Address,
        jurisdiction: Jurisdiction,
        id: BytesN<32>,
    ) -> Result<(), Error> {
        storage::config(&env).binder.require_auth();
        account.require_auth();
        if storage::bound(&env, jurisdiction, &id).is_some_and(|a| a != account) {
            return Err(Error::AlreadyBound);
        }
        storage::bind(&env, jurisdiction, &id, &account);
        events::Bound {
            id,
            account: Some(account),
        }
        .publish(&env);
        Ok(())
    }

    /// Removes a link, for example after an account is lost. Invoices that are
    /// already registered keep their seller.
    pub fn unbind(env: Env, jurisdiction: Jurisdiction, id: BytesN<32>) {
        storage::config(&env).binder.require_auth();
        storage::unbind(&env, jurisdiction, &id);
        events::Bound { id, account: None }.publish(&env);
    }

    // --- The check every financier makes ---

    /// True if the invoice is registered, undisputed and has no financier.
    pub fn is_free(env: Env, key: BytesN<32>) -> bool {
        storage::find(&env, &key).is_some_and(|r| r.status == Status::Registered)
    }

    pub fn level_of(env: Env, key: BytesN<32>) -> Option<Level> {
        storage::find(&env, &key).map(|r| r.level)
    }

    pub fn owner_of(env: Env, key: BytesN<32>) -> Option<Address> {
        storage::find(&env, &key).and_then(|r| r.owner)
    }

    pub fn record(env: Env, key: BytesN<32>) -> Option<Record> {
        storage::find(&env, &key)
    }

    /// The seller's current offer.
    pub fn offer(env: Env, key: BytesN<32>) -> Option<Ask> {
        storage::ask(&env, &key)
    }

    /// The largest advance `pledge` accepts now, in units of `token`.
    pub fn quote_max_advance(env: Env, key: BytesN<32>, token: Address) -> Result<i128, Error> {
        let config = storage::config(&env);
        let r = storage::record(&env, &key)?;
        let face = fx::to_token(&env, &config, r.face, &r.currency, &token)?;
        Ok(fx::max_advance(&config, face))
    }

    /// Face value of the seller's financed and unsettled invoices that neither
    /// a government nor an issuer number backs.
    pub fn exposure(env: Env, seller: Address, currency: Symbol) -> i128 {
        storage::exposure(&env, &seller, &currency)
    }

    // --- Financing ---

    /// Offers the invoice to financiers, or withdraws the offer with `None`.
    pub fn ask(env: Env, seller: Address, key: BytesN<32>, ask: Option<Ask>) -> Result<(), Error> {
        seller.require_auth();
        let r = storage::record(&env, &key)?;
        if r.seller != seller {
            return Err(Error::NotSeller);
        }
        require_free(&r)?;
        let open = ask.is_some();
        if let Some(a) = ask {
            if a.min_advance <= 0 {
                return Err(Error::BadAmount);
            }
            if !storage::config(&env).tokens.contains_key(a.token.clone()) {
                return Err(Error::Unsupported);
            }
            storage::set_ask(&env, &key, &a);
        } else {
            storage::remove_ask(&env, &key);
        }
        events::Asked { key, open }.publish(&env);
        Ok(())
    }

    /// Takes the seller's offer: records `factor` as the owner and moves the
    /// advance from `factor` to the seller. Both happen or neither does.
    pub fn pledge(
        env: Env,
        factor: Address,
        key: BytesN<32>,
        advance: i128,
        token: Address,
        min_level: Level,
    ) -> Result<Receipt, Error> {
        factor.require_auth();
        let (r, receipt) = take(
            &env, &key, &factor, &factor, advance, &token, min_level, false,
        )?;
        TokenClient::new(&env, &token).transfer(&factor, &r.seller, &advance);
        Ok(receipt)
    }

    /// The same for a contract that pays the advance itself. The seller must
    /// have named `caller` as the financier in the offer.
    pub fn lock(
        env: Env,
        caller: Address,
        key: BytesN<32>,
        owner: Address,
        advance: i128,
        token: Address,
        min_level: Level,
    ) -> Result<Receipt, Error> {
        caller.require_auth();
        Ok(take(
            &env, &key, &caller, &owner, advance, &token, min_level, true,
        )?
        .1)
    }

    /// Pays the invoice's owner. Takes at most what is still owed and returns
    /// the amount taken.
    pub fn pay(
        env: Env,
        payer: Address,
        key: BytesN<32>,
        amount: i128,
        token: Address,
    ) -> Result<i128, Error> {
        payer.require_auth();
        let mut r = storage::record(&env, &key)?;
        match r.status {
            Status::Pledged | Status::PartiallyPaid => {}
            Status::Disputed => return Err(Error::Disputed),
            _ => return Err(Error::NothingOwed),
        }
        let owner = r.owner.clone().ok_or(Error::NothingOwed)?;
        if r.token.as_ref() != Some(&token) {
            return Err(Error::Unsupported);
        }
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let amount = amount.min(r.owed - r.paid);
        r.paid += amount;
        if r.paid == r.owed {
            close(&env, &mut r, Status::Paid);
        } else {
            r.status = Status::PartiallyPaid;
        }
        storage::save(&env, &r);
        events::Paid {
            key,
            owner: owner.clone(),
            payer: payer.clone(),
            amount,
            total_paid: r.paid,
        }
        .publish(&env);
        TokenClient::new(&env, &token).transfer(&payer, &owner, &amount);
        Ok(amount)
    }

    /// Hands the position, and all later payments, to another financier.
    pub fn transfer_pledge(
        env: Env,
        owner: Address,
        key: BytesN<32>,
        new_owner: Address,
    ) -> Result<(), Error> {
        let mut r = owned(&env, &owner, &key)?;
        r.owner = Some(new_owner.clone());
        storage::save(&env, &r);
        events::Transferred {
            key,
            from: owner,
            to: new_owner,
        }
        .publish(&env);
        Ok(())
    }

    /// Closes an invoice that was settled outside the registry. It can never be
    /// financed again.
    pub fn release(env: Env, owner: Address, key: BytesN<32>) -> Result<(), Error> {
        let mut r = owned(&env, &owner, &key)?;
        close(&env, &mut r, Status::Released);
        storage::save(&env, &r);
        Ok(())
    }

    /// Withdraws an invoice that nobody has financed. Its key stays used.
    pub fn cancel(env: Env, seller: Address, key: BytesN<32>) -> Result<(), Error> {
        seller.require_auth();
        let mut r = storage::record(&env, &key)?;
        if r.seller != seller {
            return Err(Error::NotSeller);
        }
        require_free(&r)?;
        close(&env, &mut r, Status::Cancelled);
        storage::save(&env, &r);
        Ok(())
    }

    /// The buyer contests the invoice, which stops financing and payment until
    /// the arbiter decides.
    pub fn dispute(env: Env, buyer: Address, key: BytesN<32>, reason: Symbol) -> Result<(), Error> {
        buyer.require_auth();
        let mut r = storage::record(&env, &key)?;
        let is_buyer = r.buyer_ref == adapters::buyer_ack::account_ref(&env, &buyer)
            || storage::bound(&env, r.jurisdiction, &r.buyer_ref) == Some(buyer.clone());
        if !is_buyer {
            return Err(Error::NotBuyer);
        }
        match r.status {
            Status::Registered | Status::Pledged | Status::PartiallyPaid => {}
            Status::Disputed => return Err(Error::Disputed),
            _ => return Err(Error::Closed),
        }
        if storage::disputed_at(&env, &key).is_some() {
            return Err(Error::AlreadyDecided);
        }
        storage::set_disputed_at(&env, &key, env.ledger().timestamp());
        r.status = Status::Disputed;
        storage::save(&env, &r);
        events::Contested { key, buyer, reason }.publish(&env);
        Ok(())
    }

    /// Cancels the invoice if the dispute is `upheld`, otherwise puts it back
    /// where it was.
    pub fn resolve(env: Env, key: BytesN<32>, upheld: bool) -> Result<(), Error> {
        storage::config(&env).arbiter.require_auth();
        settle_dispute(&env, key, upheld)
    }

    /// Anyone can end a dispute that the arbiter has not decided for 30 days.
    /// The invoice goes back to where it was.
    pub fn lapse(env: Env, key: BytesN<32>) -> Result<(), Error> {
        if storage::record(&env, &key)?.status != Status::Disputed {
            return Err(Error::NotDisputed);
        }
        // Version 1 kept no date, so its disputes wait for the arbiter.
        let over = storage::disputed_at(&env, &key)
            .is_some_and(|at| env.ledger().timestamp() >= at + DISPUTE_PERIOD);
        if !over {
            return Err(Error::TimelockActive);
        }
        settle_dispute(&env, key, false)
    }

    /// Anyone can pay to keep a record live for 120 days.
    pub fn bump(env: Env, key: BytesN<32>) -> Result<(), Error> {
        storage::bump(&env, &key)
    }

    // --- Governance ---
    //
    // No function here touches an invoice or a balance. An upgrade replaces the
    // code, so it can change anything, but only two days after everyone could
    // see it.

    pub fn propose(env: Env, change: Change) -> Result<u32, Error> {
        let config = storage::config(&env);
        config.steward.require_auth();
        match &change {
            Change::AddKey(k) => check_key(k)?,
            Change::SetConfig(c) => check_config(c)?,
            Change::Upgrade(_) => {}
        }
        let ready_at = env.ledger().timestamp() + config.timelock;
        let id = storage::add_proposal(&env, &Proposal { change, ready_at });
        events::Proposed { id, ready_at }.publish(&env);
        Ok(id)
    }

    /// Anyone can carry out a proposal once its waiting period is over, for 14
    /// days. One that a later decision on the same thing replaced cannot run.
    pub fn execute(env: Env, id: u32) -> Result<(), Error> {
        let p = storage::proposal(&env, id).ok_or(Error::NotFound)?;
        let now = env.ledger().timestamp();
        if now < p.ready_at {
            return Err(Error::TimelockActive);
        }
        let kind = match &p.change {
            Change::AddKey(k) => Kind::Key(k.kid.clone()),
            Change::SetConfig(_) => Kind::Config,
            Change::Upgrade(_) => Kind::Upgrade,
        };
        if now > p.ready_at + PROPOSAL_LIFE || id < storage::from(&env, kind.clone()) {
            return Err(Error::Superseded);
        }
        storage::set_from(&env, kind, id + 1);
        storage::remove_proposal(&env, id);
        match p.change {
            Change::AddKey(k) => storage::set_gov_key(&env, &k),
            Change::SetConfig(c) => storage::set_config(&env, &c),
            Change::Upgrade(wasm) => env
                .deployer()
                .update_current_contract(ContractExecutable::Wasm(wasm)),
        }
        events::Executed { id }.publish(&env);
        Ok(())
    }

    pub fn withdraw_proposal(env: Env, id: u32) {
        storage::config(&env).steward.require_auth();
        storage::remove_proposal(&env, id);
    }

    /// Takes effect at once, also on proposals to add the key that are still
    /// waiting. Invoices registered under the key stay valid.
    pub fn revoke_key(env: Env, kid: Bytes) {
        storage::config(&env).steward.require_auth();
        storage::set_from(&env, Kind::Key(kid.clone()), storage::next_proposal(&env));
        storage::remove_gov_key(&env, &kid);
        events::KeyRevoked { kid }.publish(&env);
    }

    pub fn config(env: Env) -> Config {
        storage::config(&env)
    }

    pub fn gov_key(env: Env, kid: Bytes) -> Option<GovKey> {
        storage::gov_key(&env, &kid)
    }

    pub fn proposal(env: Env, id: u32) -> Option<Proposal> {
        storage::proposal(&env, id)
    }

    pub fn binding(env: Env, jurisdiction: Jurisdiction, id: BytesN<32>) -> Option<Address> {
        storage::bound(&env, jurisdiction, &id)
    }

    pub fn version() -> u32 {
        3
    }
}

fn insert(env: &Env, d: Derived, seller: Address, due: u64) -> Result<BytesN<32>, Error> {
    if storage::find(env, &d.key).is_some() {
        return Err(Error::AlreadyRegistered);
    }
    if d.face <= 0 {
        return Err(Error::BadAmount);
    }
    let r = Record {
        key: d.key.clone(),
        level: d.level,
        jurisdiction: d.jurisdiction,
        seller: seller.clone(),
        buyer_ref: d.buyer_ref,
        face: d.face,
        currency: d.currency.clone(),
        issued: d.issued,
        due,
        status: Status::Registered,
        owner: None,
        token: None,
        advance: 0,
        owed: 0,
        paid: 0,
        evidence: d.evidence,
        test_key: d.test_key,
        registered_ledger: env.ledger().sequence(),
    };
    storage::save(env, &r);
    events::Registered {
        key: d.key.clone(),
        seller,
        level: d.level,
        jurisdiction: d.jurisdiction,
        face: d.face,
        currency: d.currency,
        test_key: d.test_key,
    }
    .publish(env);
    Ok(d.key)
}

/// Runs every check, then records the new owner. `taker` is who accepts the
/// offer; `owner` is who will be paid.
#[allow(clippy::too_many_arguments)]
fn take(
    env: &Env,
    key: &BytesN<32>,
    taker: &Address,
    owner: &Address,
    advance: i128,
    token: &Address,
    min_level: Level,
    external: bool,
) -> Result<(Record, Receipt), Error> {
    let config = storage::config(env);
    let mut r = storage::record(env, key)?;
    require_free(&r)?;
    if r.level < min_level {
        return Err(Error::LevelTooLow);
    }
    if advance <= 0 {
        return Err(Error::BadAmount);
    }
    let owed = fx::to_token(env, &config, r.face, &r.currency, token)?;
    if advance > owed {
        return Err(Error::AmountExceedsSigned);
    }
    if advance > fx::max_advance(&config, owed) {
        return Err(Error::AdvanceExceedsQuote);
    }
    let accepted = storage::ask(env, key).is_some_and(|a| {
        a.token == *token
            && advance >= a.min_advance
            && env.ledger().timestamp() <= a.expires
            && match &a.financier {
                Some(f) => f == taker,
                None => !external,
            }
    });
    if !accepted {
        return Err(Error::NotOffered);
    }
    r.status = Status::Pledged;
    r.owner = Some(owner.clone());
    r.token = Some(token.clone());
    r.advance = advance;
    r.owed = owed;
    storage::save(env, &r);
    storage::remove_ask(env, key);
    if r.level < Level::GovSigned {
        if r.level == Level::IssuerSigned {
            storage::mark_counted(env, key);
        }
        let open = storage::exposure(env, &r.seller, &r.currency);
        let open = open.checked_add(r.face).ok_or(Error::BadAmount)?;
        storage::set_exposure(env, &r.seller, &r.currency, open);
    }
    events::Pledged {
        key: key.clone(),
        owner: owner.clone(),
        advance,
        owed,
        token: token.clone(),
        external,
    }
    .publish(env);
    let receipt = Receipt {
        key: key.clone(),
        level: r.level,
        owner: owner.clone(),
        advance,
        owed,
    };
    Ok((r, receipt))
}

fn require_free(r: &Record) -> Result<(), Error> {
    match r.status {
        Status::Registered => Ok(()),
        Status::Pledged | Status::PartiallyPaid => Err(Error::AlreadyPledged),
        Status::Disputed => Err(Error::Disputed),
        Status::Paid | Status::Released | Status::Cancelled => Err(Error::Closed),
    }
}

/// Loads an open position and authenticates its owner.
fn owned(env: &Env, owner: &Address, key: &BytesN<32>) -> Result<Record, Error> {
    owner.require_auth();
    let r = storage::record(env, key)?;
    if r.owner.as_ref() != Some(owner) {
        return Err(Error::NotOwner);
    }
    match r.status {
        Status::Pledged | Status::PartiallyPaid => Ok(r),
        Status::Disputed => Err(Error::Disputed),
        _ => Err(Error::Closed),
    }
}

fn settle_dispute(env: &Env, key: BytesN<32>, upheld: bool) -> Result<(), Error> {
    let mut r = storage::record(env, &key)?;
    if r.status != Status::Disputed {
        return Err(Error::NotDisputed);
    }
    if upheld {
        close(env, &mut r, Status::Cancelled);
    } else {
        r.status = match (&r.owner, r.paid) {
            (None, _) => Status::Registered,
            (Some(_), 0) => Status::Pledged,
            (Some(_), _) => Status::PartiallyPaid,
        };
    }
    storage::save(env, &r);
    events::Resolved {
        key,
        status: r.status,
    }
    .publish(env);
    Ok(())
}

/// Moves a record to a final status. The caller saves it.
fn close(env: &Env, r: &mut Record, status: Status) {
    let counted = match r.level {
        Level::GovSigned => false,
        Level::IssuerSigned => storage::take_counted(env, &r.key),
        Level::BuyerAcked | Level::Unverified => r.owner.is_some(),
    };
    if counted {
        let open = storage::exposure(env, &r.seller, &r.currency) - r.face;
        storage::set_exposure(env, &r.seller, &r.currency, open);
    }
    r.status = status;
    storage::remove_ask(env, &r.key);
    events::Closed {
        key: r.key.clone(),
        status,
    }
    .publish(env);
}

fn check_config(c: &Config) -> Result<(), Error> {
    let ok = (1..=MAX_BPS).contains(&c.advance_bps)
        && (1..=MAX_BPS).contains(&c.max_deviation_bps)
        && c.max_price_age > 0
        && c.timelock >= MIN_TIMELOCK
        && (1..=10).contains(&c.price_rounds)
        && c.tokens
            .values()
            .iter()
            .all(|t| t.decimals <= MAX_TOKEN_DECIMALS)
        && c.feeds.values().iter().all(|f| f.decimals <= fx::SCALE);
    ok.then_some(()).ok_or(Error::BadConfig)
}

fn check_key(k: &GovKey) -> Result<(), Error> {
    let ok = pledge_crypto::rs256::is_valid_modulus(&k.modulus.to_array())
        && !k.kid.is_empty()
        && !k.issuer.is_empty()
        && k.not_before < k.not_after;
    ok.then_some(()).ok_or(Error::BadConfig)
}
