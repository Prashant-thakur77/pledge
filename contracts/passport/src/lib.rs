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
//! A dispute that the buyer wins means that the money was never owed, so it
//! also takes back an "overdue" recorded before.
//!
//! What counts depends on what the register could prove:
//!
//! - a **buyer** is counted only if a government signature or the buyer itself
//!   says who owes the money. A stranger who writes down a tax number cannot
//!   touch that company's history;
//! - an **unverified** invoice counts for nobody;
//! - the due date is the seller's word unless the buyer signed for it. It
//!   counts only if the passport saw the invoice at least `min_term` before
//!   it, so an old invoice cannot make anyone late or punctual;
//! - a foreign buyer, or one that a private registration hides, is nobody
//!   that can be looked up, so the invoice counts for the seller only.
//!
//! What it does not prove: anyone may pay an invoice, so a seller can give its
//! buyer a good history without the buyer taking part. With real government
//! keys each such invoice is a tax declaration by a registered company; with
//! TEST keys it costs nothing, and `test_keys` says how many there were. And a
//! seller that was paid outside the register can leave an invoice open here
//! until it counts as overdue. The buyer's answer to that is a dispute.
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
    /// How many of those have not been seen paid or closed since.
    pub late_now: u32,
    /// Disputed by the buyer, whoever won.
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
    /// Ledger time of the first reading.
    pub first: u64,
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
    /// `unknown_buyer` is the hash of "URP", which versions 1 and 2 of the
    /// register recorded for every foreign buyer. `min_term` is in seconds.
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
        let before: Seen = read(&env, &Key::Seen(key.clone())).unwrap_or_default();
        let mut seen = before.clone();
        let new = seen.first == 0;
        if new {
            seen.first = now;
        }
        // Whether the due date can be held against, or credited to, anyone.
        let min_term: u64 = get(&env, &Key::MinTerm);
        let dated = r.level == BUYER_ACKED || r.due >= seen.first.saturating_add(min_term);

        let step: fn(&mut History) = match r.status {
            Status::Pledged | Status::PartiallyPaid if dated && now > r.due && !seen.overdue => {
                seen.overdue = true;
                |h| {
                    h.overdue += 1;
                    h.late_now += 1;
                }
            }
            Status::Paid if !seen.done => {
                seen.done = true;
                if seen.overdue {
                    |h| {
                        h.paid_late += 1;
                        h.late_now -= 1;
                    }
                } else if dated && now <= r.due {
                    |h| h.paid_by_due += 1
                } else {
                    |h| h.paid_time_unknown += 1
                }
            }
            Status::Disputed if !seen.disputed => {
                seen.disputed = true;
                |h| h.disputed += 1
            }
            // Only a dispute that the buyer won cancels a financed invoice.
            Status::Cancelled if !seen.done => {
                let (known, late) = (seen.disputed, seen.overdue);
                seen = Seen {
                    disputed: true,
                    overdue: false,
                    done: true,
                    ..seen
                };
                match (known, late) {
                    (true, false) => |_| {},
                    (false, false) => |h| h.disputed += 1,
                    (true, true) => forgive,
                    (false, true) => |h| {
                        h.disputed += 1;
                        forgive(h);
                    },
                }
            }
            Status::Released if !seen.done => {
                seen.done = true;
                if seen.overdue {
                    |h| {
                        h.closed_elsewhere += 1;
                        h.late_now -= 1;
                    }
                } else {
                    |h| h.closed_elsewhere += 1
                }
            }
            _ => |_| {},
        };

        env.storage().instance().extend_ttl(THRESHOLD, BUMP);
        if seen == before {
            return Ok(seen);
        }
        let record = |subject: Subject| {
            let k = Key::History(subject);
            let mut h: History = read(&env, &k).unwrap_or_default();
            if new {
                h.financed += 1;
                h.test_keys += r.test_key as u32;
            }
            step(&mut h);
            if h.first == 0 {
                h.first = now;
            }
            h.last = now;
            write(&env, &k, &h);
        };
        record(Subject::Seller(r.seller.clone()));
        let buyer_known = matches!(r.level, BUYER_ACKED | GOV_SIGNED)
            && Self::names_buyer(env.clone(), r.buyer_ref.clone());
        if buyer_known {
            record(Subject::Buyer(r.buyer_ref.clone()));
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

    /// False for a reference that stands for nobody who can be looked up.
    pub fn names_buyer(env: Env, buyer_ref: BytesN<32>) -> bool {
        register::names_buyer(&buyer_ref)
            && buyer_ref != get::<BytesN<32>>(&env, &Key::UnknownBuyer)
    }

    pub fn registry(env: Env) -> Address {
        get(&env, &Key::Registry)
    }

    /// Seconds between the first reading and the due date, below which the date
    /// does not count.
    pub fn min_term(env: Env) -> u64 {
        get(&env, &Key::MinTerm)
    }
}

fn get<T: TryFromVal<Env, Val>>(env: &Env, k: &Key) -> T {
    env.storage().instance().get(k).unwrap()
}

fn forgive(h: &mut History) {
    h.overdue -= 1;
    h.late_now -= 1;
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
