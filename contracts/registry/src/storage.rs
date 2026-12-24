use crate::{
    errors::Error,
    types::{Ask, Config, GovKey, Jurisdiction, Proposal, Record},
};
use soroban_sdk::{contracttype, Address, Bytes, BytesN, Env, IntoVal, Symbol, TryFromVal, Val};

/// 120 days, at five seconds per ledger.
const BUMP_TO: u32 = 120 * 17_280;

#[contracttype]
#[derive(Clone)]
pub enum Slot {
    Config,
    NextProposal,
    Invoice(BytesN<32>),
    Ask(BytesN<32>),
    GovKey(Bytes),
    Binding(Jurisdiction, BytesN<32>),
    Exposure(Address, Symbol),
    Proposal(u32),
    /// When the buyer disputed an invoice. Kept after the decision.
    Disputed(BytesN<32>),
    /// Marks a level 2 invoice that was added to the exposure. Version 1 did
    /// not add them, and those must not be subtracted.
    Counted(BytesN<32>),
    /// The lowest number that a proposal of this kind may still have.
    From(Kind),
}

/// What a proposal decides. A later decision on the same thing replaces the
/// earlier ones.
#[contracttype]
#[derive(Clone)]
pub enum Kind {
    Key(Bytes),
    Config,
    Upgrade,
}

fn get<V: TryFromVal<Env, Val>>(env: &Env, key: &Slot) -> Option<V> {
    env.storage().persistent().get(key)
}

fn set<V: IntoVal<Env, Val>>(env: &Env, key: &Slot, value: &V) {
    env.storage().persistent().set(key, value);
}

pub fn config(env: &Env) -> Config {
    env.storage().instance().get(&Slot::Config).unwrap()
}

pub fn set_config(env: &Env, c: &Config) {
    env.storage().instance().set(&Slot::Config, c);
}

pub fn find(env: &Env, key: &BytesN<32>) -> Option<Record> {
    get(env, &Slot::Invoice(key.clone()))
}

pub fn record(env: &Env, key: &BytesN<32>) -> Result<Record, Error> {
    find(env, key).ok_or(Error::NotFound)
}

pub fn save(env: &Env, r: &Record) {
    set(env, &Slot::Invoice(r.key.clone()), r);
}

pub fn ask(env: &Env, key: &BytesN<32>) -> Option<Ask> {
    get(env, &Slot::Ask(key.clone()))
}

pub fn set_ask(env: &Env, key: &BytesN<32>, ask: &Ask) {
    set(env, &Slot::Ask(key.clone()), ask);
}

pub fn remove_ask(env: &Env, key: &BytesN<32>) {
    env.storage().persistent().remove(&Slot::Ask(key.clone()));
}

/// Pays the rent of a record for the next 120 days. Writes do not do this:
/// an archived entry can be restored but never created again, so an unpaid rent
/// cannot free an invoice.
pub fn bump(env: &Env, key: &BytesN<32>) -> Result<(), Error> {
    record(env, key)?;
    let to = BUMP_TO.min(env.storage().max_ttl());
    let slot = Slot::Invoice(key.clone());
    env.storage().persistent().extend_ttl(&slot, to, to);
    Ok(())
}

pub fn gov_key(env: &Env, kid: &Bytes) -> Option<GovKey> {
    get(env, &Slot::GovKey(kid.clone()))
}

pub fn set_gov_key(env: &Env, k: &GovKey) {
    set(env, &Slot::GovKey(k.kid.clone()), k);
}

pub fn remove_gov_key(env: &Env, kid: &Bytes) {
    env.storage()
        .persistent()
        .remove(&Slot::GovKey(kid.clone()));
}

pub fn bound(env: &Env, j: Jurisdiction, id: &BytesN<32>) -> Option<Address> {
    get(env, &Slot::Binding(j, id.clone()))
}

pub fn bind(env: &Env, j: Jurisdiction, id: &BytesN<32>, who: &Address) {
    set(env, &Slot::Binding(j, id.clone()), who);
}

pub fn unbind(env: &Env, j: Jurisdiction, id: &BytesN<32>) {
    env.storage()
        .persistent()
        .remove(&Slot::Binding(j, id.clone()));
}

pub fn exposure(env: &Env, seller: &Address, currency: &Symbol) -> i128 {
    get(env, &Slot::Exposure(seller.clone(), currency.clone())).unwrap_or(0)
}

pub fn set_exposure(env: &Env, seller: &Address, currency: &Symbol, amount: i128) {
    set(
        env,
        &Slot::Exposure(seller.clone(), currency.clone()),
        &amount,
    );
}

pub fn disputed_at(env: &Env, key: &BytesN<32>) -> Option<u64> {
    get(env, &Slot::Disputed(key.clone()))
}

pub fn set_disputed_at(env: &Env, key: &BytesN<32>, time: u64) {
    set(env, &Slot::Disputed(key.clone()), &time);
}

pub fn mark_counted(env: &Env, key: &BytesN<32>) {
    set(env, &Slot::Counted(key.clone()), &true);
}

/// Removes the mark and tells whether there was one.
pub fn take_counted(env: &Env, key: &BytesN<32>) -> bool {
    let slot = Slot::Counted(key.clone());
    let marked = env.storage().persistent().has(&slot);
    if marked {
        env.storage().persistent().remove(&slot);
    }
    marked
}

/// Every proposal of this kind made before number `id` can no longer run.
pub fn set_from(env: &Env, kind: Kind, id: u32) {
    set(env, &Slot::From(kind), &id);
}

pub fn from(env: &Env, kind: Kind) -> u32 {
    get(env, &Slot::From(kind)).unwrap_or(0)
}

pub fn next_proposal(env: &Env) -> u32 {
    let s = env.storage().instance();
    s.get(&Slot::NextProposal).unwrap_or(0)
}

pub fn add_proposal(env: &Env, p: &Proposal) -> u32 {
    let id = next_proposal(env);
    env.storage().instance().set(&Slot::NextProposal, &(id + 1));
    set(env, &Slot::Proposal(id), p);
    id
}

pub fn proposal(env: &Env, id: u32) -> Option<Proposal> {
    get(env, &Slot::Proposal(id))
}

pub fn remove_proposal(env: &Env, id: u32) {
    env.storage().persistent().remove(&Slot::Proposal(id));
}
