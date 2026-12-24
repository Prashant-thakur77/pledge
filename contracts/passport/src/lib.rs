//! # Payment passport
//!
//! A repayment history for each buyer and each seller, built only from what
//! the register shows. Anyone can call [`observe`](Passport::observe) with the
//! key of a financed invoice. The passport reads the register at that moment
//! and records what the ledger clock proves:
//!
//! - **financed**: counted once per invoice;
//! - **paid by the due date**: the register showed it paid while the ledger
//!   time was not yet past the due date;
//! - **overdue**: the register showed it unpaid after the due date;
//! - **paid late**: paid after it had been seen overdue;
//! - **paid, time unknown**: first seen paid after the due date, and nobody
//!   showed it overdue before that;
//! - **disputed**, and **closed elsewhere** (released by the financier).
//!
//! What counts depends on what the register could prove:
//!
//! - a **buyer** is counted only if a government signature or the buyer itself
//!   says who owes the money. A stranger who writes down a tax number cannot
//!   touch that company's history;
//! - an **unverified** invoice counts for nobody;
//! - the due date is the seller's word unless the buyer signed for it. A date
//!   sooner than `min_term` after issue is taken as no agreement, so it can
//!   make nobody late or punctual;
//! - an export invoice carries "URP" in place of the buyer's tax number. That
//!   names nobody, so it counts for the seller only.
//!
//! What it does not prove: a seller and a buyer who work together can pay each
//! other and build a history. With real government keys each such invoice is a
//! tax declaration by a registered company; with TEST keys it costs nothing,
//! and `test_keys` says how many there were.
//!
//! No reporter is trusted: a reading is the same whoever asks for it. A keeper
//! that calls `observe` after each payment and at each due date keeps the
//! "time unknown" count near zero, but any account can do it.
#![no_std]

use pledge_kit::register::{self, Status, BUYER_ACKED, GOV_SIGNED, UNVERIFIED};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    TryFromVal, Val,
};

/// About one day of ledgers.
const DAY: u32 = 17_280;
/// Histories and observations stay live this long after each write.
const BUMP: u32 = 120 * DAY;
const THRESHOLD: u32 = BUMP - DAY;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The register has no such invoice.
    NotFound = 1,
    /// Nobody has financed the invoice, so it says nothing about repayment.
    NotFinanced = 2,
    /// The invoice is unverified, so it proves nothing about anyone.
    NotProven = 3,
}

/// Whose history.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Subject {
    /// The register's `buyer_ref`.
    Buyer(BytesN<32>),
    Seller(Address),
}

/// Counts of invoices, each one backed by a reading of the register.
#[contracttype]
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct History {
    pub financed: u32,
    pub paid_by_due: u32,
    pub paid_late: u32,
    pub paid_time_unknown: u32,
    /// Seen unpaid after the due date, whether or not paid since.
    pub overdue: u32,
    pub disputed: u32,
    /// Released by the financier: settled outside the register.
    pub closed_elsewhere: u32,
    /// How many of the financed invoices were checked with a demonstration
    /// key. A lender can leave them out.
    pub test_keys: u32,
    /// Ledger time of the first and the latest entry.
    pub first: u64,
    pub last: u64,
}

/// What the passport has recorded about one invoice.
#[contracttype]
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Seen {
    pub counted: bool,
    pub overdue: bool,
    pub disputed: bool,
    /// Paid or closed: nothing more will be recorded.
    pub done: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Observed {
    #[topic]
    pub key: BytesN<32>,
    /// Nothing if the invoice does not prove who the buyer is.
    pub buyer_ref: Option<BytesN<32>>,
    pub seller: Address,
    pub seen: Seen,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Registry,
    UnknownBuyer,
    MinTerm,
    Seen(BytesN<32>),
    History(Subject),
}

#[contract]
pub struct Passport;

#[contractimpl]
impl Passport {
    /// `unknown_buyer` is the register's hash of "URP". `min_term` is in
    /// seconds.
    pub fn __constructor(env: Env, registry: Address, unknown_buyer: BytesN<32>, min_term: u64) {
        let store = env.storage().instance();
        store.set(&Key::Registry, &registry);
        store.set(&Key::UnknownBuyer, &unknown_buyer);
        store.set(&Key::MinTerm, &min_term);
    }

    /// Reads the invoice in the register and records anything new it proves.
    /// Calling it again changes nothing until the invoice moves on.
    pub fn observe(env: Env, key: BytesN<32>) -> Result<Seen, Error> {
        let r = register::invoice(&env, &get(&env, &Key::Registry), &key).ok_or(Error::NotFound)?;
        if r.owner.is_none() {
            return Err(Error::NotFinanced);
        }
        if r.level == UNVERIFIED {
            return Err(Error::NotProven);
        }
        let now = env.ledger().timestamp();
        // Whether the due date can be held against, or credited to, anyone.
        let dated =
            r.level == BUYER_ACKED || r.due > r.issued.saturating_add(get(&env, &Key::MinTerm));

        let before: Seen = read(&env, &Key::Seen(key.clone())).unwrap_or_default();
        let mut seen = before.clone();
        let mut add = History::default();
        if !seen.counted {
            seen.counted = true;
            add.financed = 1;
            add.test_keys = r.test_key as u32;
        }
        match r.status {
            Status::Pledged | Status::PartiallyPaid if dated && now > r.due && !seen.overdue => {
                seen.overdue = true;
                add.overdue = 1;
            }
            Status::Paid if !seen.done => {
                seen.done = true;
                if seen.overdue {
                    add.paid_late = 1;
                } else if dated && now <= r.due {
                    add.paid_by_due = 1;
                } else {
                    add.paid_time_unknown = 1;
                }
            }
            Status::Disputed if !seen.disputed => {
                seen.disputed = true;
                add.disputed = 1;
            }
            Status::Released | Status::Cancelled if !seen.done => {
                seen.done = true;
                add.closed_elsewhere = 1;
            }
            _ => {}
        }

        env.storage().instance().extend_ttl(THRESHOLD, BUMP);
        if seen == before {
            return Ok(seen);
        }
        record(&env, &Subject::Seller(r.seller.clone()), &add, now);
        let buyer_known = matches!(r.level, BUYER_ACKED | GOV_SIGNED)
            && r.buyer_ref != get::<BytesN<32>>(&env, &Key::UnknownBuyer);
        if buyer_known {
            record(&env, &Subject::Buyer(r.buyer_ref.clone()), &add, now);
        }
        write(&env, &Key::Seen(key.clone()), &seen);
        Observed {
            key,
            buyer_ref: buyer_known.then_some(r.buyer_ref),
            seller: r.seller,
            seen: seen.clone(),
        }
        .publish(&env);
        Ok(seen)
    }

    /// The history of a buyer or a seller; all zeros if nothing was recorded.
    pub fn history(env: Env, subject: Subject) -> History {
        read(&env, &Key::History(subject)).unwrap_or_default()
    }

    /// What has been recorded about one invoice.
    pub fn seen(env: Env, key: BytesN<32>) -> Option<Seen> {
        read(&env, &Key::Seen(key))
    }

    pub fn registry(env: Env) -> Address {
        get(&env, &Key::Registry)
    }

    /// Seconds after issue before which a due date counts as no agreement.
    pub fn min_term(env: Env) -> u64 {
        get(&env, &Key::MinTerm)
    }
}

fn get<T: TryFromVal<Env, Val>>(env: &Env, k: &Key) -> T {
    env.storage().instance().get(k).unwrap()
}

/// Adds one invoice's new entries to a history.
fn record(env: &Env, subject: &Subject, add: &History, now: u64) {
    let k = Key::History(subject.clone());
    let mut h: History = read(env, &k).unwrap_or_default();
    h.financed += add.financed;
    h.paid_by_due += add.paid_by_due;
    h.paid_late += add.paid_late;
    h.paid_time_unknown += add.paid_time_unknown;
    h.overdue += add.overdue;
    h.disputed += add.disputed;
    h.closed_elsewhere += add.closed_elsewhere;
    h.test_keys += add.test_keys;
    if h.first == 0 {
        h.first = now;
    }
    h.last = now;
    write(env, &k, &h);
}

fn read<T: TryFromVal<Env, Val>>(env: &Env, k: &Key) -> Option<T> {
    let v = env.storage().persistent().get(k);
    if v.is_some() {
        env.storage().persistent().extend_ttl(k, THRESHOLD, BUMP);
    }
    v
}

fn write<T: soroban_sdk::IntoVal<Env, Val>>(env: &Env, k: &Key, v: &T) {
    env.storage().persistent().set(k, v);
    env.storage().persistent().extend_ttl(k, THRESHOLD, BUMP);
}
