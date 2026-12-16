//! MOCK. A SEP-40 oracle whose prices an administrator sets by hand. It exists
//! for tests and for currencies without a feed on testnet.
#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol, Vec};

const ROUND: u64 = 300;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
enum Key {
    Admin,
    /// A constant rate, reported as fresh in every round.
    Fixed(Asset),
    /// An explicit history, newest first.
    History(Asset),
}

#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
    }

    pub fn set_fixed(env: Env, asset: Asset, price: i128) {
        admin(&env).require_auth();
        let s = env.storage().instance();
        s.remove(&Key::History(asset.clone()));
        s.set(&Key::Fixed(asset), &price);
    }

    pub fn set_history(env: Env, asset: Asset, newest_first: Vec<PriceData>) {
        admin(&env).require_auth();
        env.storage()
            .instance()
            .set(&Key::History(asset), &newest_first);
    }

    pub fn decimals() -> u32 {
        14
    }

    pub fn resolution() -> u32 {
        ROUND as u32
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        Self::prices(env, asset, 1)?.first()
    }

    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let s = env.storage().instance();
        if let Some(h) = s.get::<_, Vec<PriceData>>(&Key::History(asset.clone())) {
            return Some(h.slice(..records.min(h.len())));
        }
        let price: i128 = s.get(&Key::Fixed(asset))?;
        let now = env.ledger().timestamp() / ROUND * ROUND;
        let mut out = Vec::new(&env);
        for i in 0..records as u64 {
            out.push_back(PriceData {
                price,
                timestamp: now.saturating_sub(i * ROUND),
            });
        }
        Some(out)
    }
}

fn admin(env: &Env) -> Address {
    env.storage().instance().get(&Key::Admin).unwrap()
}
