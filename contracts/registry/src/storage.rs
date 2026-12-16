use crate::{
    errors::Error,
    types::{Ask, Config, GovKey, Jurisdiction, Proposal, Record},
};
use soroban_sdk::{contracttype, Address, Bytes, BytesN, Env, IntoVal, Symbol, TryFromVal, Val};

const DAY: u32 = 17_280; // ledgers, at five seconds each
const RENEW_BELOW: u32 = 30 * DAY;
const RENEW_TO: u32 = 120 * DAY;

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
}

fn get<V: TryFromVal<Env, Val>>(env: &Env, key: &Slot) -> Option<V> {
    env.storage().persistent().get(key)
}

fn set<V: IntoVal<Env, Val>>(env: &Env, key: &Slot, value: &V) {
    env.storage().persistent().set(key, value);
    renew(env, key);
}

fn renew(env: &Env, key: &Slot) {
    let to = RENEW_TO.min(env.storage().max_ttl());
    env.storage()
        .persistent()
        .extend_ttl(key, RENEW_BELOW.min(to), to);
}

pub fn config(env: &Env) -> Config {
    let to = RENEW_TO.min(env.storage().max_ttl());
    env.storage().instance().extend_ttl(RENEW_BELOW.min(to), to);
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

pub fn renew_record(env: &Env, key: &BytesN<32>) -> Result<(), Error> {
    record(env, key)?;
    renew(env, &Slot::Invoice(key.clone()));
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

pub fn add_proposal(env: &Env, p: &Proposal) -> u32 {
    let s = env.storage().instance();
    let id: u32 = s.get(&Slot::NextProposal).unwrap_or(0);
    s.set(&Slot::NextProposal, &(id + 1));
    set(env, &Slot::Proposal(id), p);
    id
}

pub fn proposal(env: &Env, id: u32) -> Option<Proposal> {
    get(env, &Slot::Proposal(id))
}

pub fn remove_proposal(env: &Env, id: u32) {
    env.storage().persistent().remove(&Slot::Proposal(id));
}
