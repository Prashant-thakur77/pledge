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
//! No entry rests on anyone's word, so the history needs no trusted reporter.
//! A keeper that calls `observe` after each payment and at each due date keeps
//! the "time unknown" count near zero, but any account can do it.
//!
//! The buyer is known by the register's `buyer_ref`: the hashed tax number of
//! the buyer, or its hashed account when the buyer acknowledged the invoice.
#![no_std]

use pledge_kit::register::RegisterClient;
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env, Map,
    Symbol, TryFromVal, Val,
};

/// About one day of ledgers.
const DAY: u32 = 17_280;
/// Histories and observations stay live this long after each write.
const BUMP: u32 = 120 * DAY;
const THRESHOLD: u32 = BUMP - DAY;

// The register's status numbers.
const PLEDGED: u32 = 1;
const PARTIALLY_PAID: u32 = 2;
const PAID: u32 = 3;
const DISPUTED: u32 = 4;
const RELEASED: u32 = 5;
const CANCELLED: u32 = 6;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The register has no such invoice.
    NotFound = 1,
    /// Nobody has financed the invoice, so it says nothing about repayment.
    NotFinanced = 2,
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
    pub buyer_ref: BytesN<32>,
    pub seller: Address,
    pub seen: Seen,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Registry,
    Seen(BytesN<32>),
    History(Subject),
}

#[contract]
pub struct Passport;

#[contractimpl]
impl Passport {
    pub fn __constructor(env: Env, registry: Address) {
        env.storage().instance().set(&Key::Registry, &registry);
    }

    /// Reads the invoice in the register and records anything new it proves.
    /// Calling it again changes nothing until the invoice moves on.
    pub fn observe(env: Env, key: BytesN<32>) -> Result<Seen, Error> {
        let registry: Address = env.storage().instance().get(&Key::Registry).unwrap();
        let m = RegisterClient::new(&env, &registry)
            .record(&key)
            .ok_or(Error::NotFound)?;
        let owner: Option<Address> = field(&env, &m, "owner");
        if owner.is_none() {
            return Err(Error::NotFinanced);
        }
        let status: u32 = field(&env, &m, "status");
        let due: u64 = field(&env, &m, "due");
        let now = env.ledger().timestamp();

        let before: Seen = read(&env, &Key::Seen(key.clone())).unwrap_or_default();
        let mut seen = before.clone();
        let mut add = History::default();
        if !seen.counted {
            seen.counted = true;
            add.financed = 1;
            add.test_keys = field::<bool>(&env, &m, "test_key") as u32;
        }
        match status {
            PLEDGED | PARTIALLY_PAID if now > due && !seen.overdue => {
                seen.overdue = true;
                add.overdue = 1;
            }
            PAID if !seen.done => {
                seen.done = true;
                if seen.overdue {
                    add.paid_late = 1;
                } else if now <= due {
                    add.paid_by_due = 1;
                } else {
                    add.paid_time_unknown = 1;
                }
            }
            DISPUTED if !seen.disputed => {
                seen.disputed = true;
                add.disputed = 1;
            }
            RELEASED | CANCELLED if !seen.done => {
                seen.done = true;
                add.closed_elsewhere = 1;
            }
            _ => {}
        }

        env.storage().instance().extend_ttl(THRESHOLD, BUMP);
        if seen == before {
            return Ok(seen);
        }
        let buyer_ref: BytesN<32> = field(&env, &m, "buyer_ref");
        let seller: Address = field(&env, &m, "seller");
        for subject in [
            Subject::Buyer(buyer_ref.clone()),
            Subject::Seller(seller.clone()),
        ] {
            let k = Key::History(subject);
            let mut h: History = read(&env, &k).unwrap_or_default();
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
            write(&env, &k, &h);
        }
        write(&env, &Key::Seen(key.clone()), &seen);
        Observed {
            key,
            buyer_ref,
            seller,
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
        env.storage().instance().get(&Key::Registry).unwrap()
    }
}

fn field<T: TryFromVal<Env, Val>>(env: &Env, m: &Map<Symbol, Val>, name: &str) -> T {
    let v = m.get(Symbol::new(env, name)).expect("missing field");
    T::try_from_val(env, &v).unwrap_or_else(|_| panic!("bad field"))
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
