//! # Price guard
//!
//! One SEP-40 price that several providers must agree on. Any contract that
//! already reads a SEP-40 oracle, the invoice register among them, can read
//! this one instead without a change to its code.
//!
//! [`lastprice`](PriceGuard::lastprice) asks every source, drops the ones that
//! fail, are too old or are not positive, and answers with the median of the
//! rest. It answers nothing at all when
//!
//! - fewer than `min_providers` different providers are left, so two feeds run
//!   by one operator count once, or
//! - the highest and the lowest price are more than `max_spread_bps` apart.
//!
//! A reader that gets no price must stop, as the register does. That makes a
//! single wrong or bought feed a pause, not a loss: it can move the answer by
//! at most the permitted spread.
//!
//! The rules are fixed when the contract is made. There is no administrator
//! and nothing to upgrade.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, Address, BytesN, Env, Map,
    Symbol, Vec, I256,
};

/// Decimals of every price this contract returns.
pub const DECIMALS: u32 = 14;
const MAX_SOURCES: u32 = 7;
const MAX_BPS: u32 = 10_000;
/// About one day of ledgers.
const LEDGER_DAY: u32 = 17_280;
const BUMP: u32 = 120 * LEDGER_DAY;
const THRESHOLD: u32 = BUMP - LEDGER_DAY;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    BadRules = 1,
}

/// SEP-40 asset identifier.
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

/// The part of SEP-40 that is read here.
#[contractclient(name = "Sep40Client")]
pub trait Sep40 {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
}

/// One round of a Chainlink data feed.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Round {
    pub answer: I256,
    pub round_id: u64,
    pub timestamp: u64,
}

/// The part of the Chainlink data feeds proxy that is read here.
#[contractclient(name = "ChainlinkClient")]
pub trait Chainlink {
    fn latest_round(env: Env, data_id: BytesN<32>, decimals: u32) -> Round;
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Feed {
    /// A SEP-40 oracle, and the name it knows the asset by.
    Sep40(Address, Asset),
    /// A Chainlink data feeds proxy and the feed's id.
    Chainlink(Address, BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Source {
    /// Who runs the feed. Feeds of one provider count once.
    pub provider: Symbol,
    pub feed: Feed,
    /// Decimals of the feed's prices.
    pub decimals: u32,
    /// Seconds after which an answer no longer counts. Set it just above the
    /// longest pause the provider promises.
    pub max_age: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rules {
    /// The sources of each asset. The first must be a SEP-40 oracle, because
    /// [`prices`](PriceGuard::prices) passes on its history.
    pub assets: Map<Symbol, Vec<Source>>,
    pub min_providers: u32,
    pub max_spread_bps: u32,
    /// Seconds between two rounds of the first source, for SEP-40 readers.
    pub resolution: u32,
}

/// What one source said, for people who want to see why a price was refused.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Answer {
    pub provider: Symbol,
    /// False when the feed failed or its answer is too old or not positive.
    /// The price and the time are then 0.
    pub counted: bool,
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
enum Key {
    Rules,
}

#[contract]
pub struct PriceGuard;

#[contractimpl]
impl PriceGuard {
    pub fn __constructor(env: Env, rules: Rules) -> Result<(), Error> {
        let mut good = rules.min_providers >= 2
            && rules.max_spread_bps > 0
            && rules.max_spread_bps < MAX_BPS
            && rules.resolution > 0
            && !rules.assets.is_empty();
        for (_, sources) in rules.assets.iter() {
            good &= sources.len() <= MAX_SOURCES
                && providers(&env, sources.iter().map(|s| s.provider)) >= rules.min_providers
                && matches!(sources.first().map(|s| s.feed), Some(Feed::Sep40(..)))
                && sources.iter().all(|s| s.decimals <= 18 && s.max_age > 0);
        }
        if !good {
            return Err(Error::BadRules);
        }
        env.storage().instance().set(&Key::Rules, &rules);
        Ok(())
    }

    pub fn rules(env: Env) -> Rules {
        rules(&env)
    }

    pub fn decimals() -> u32 {
        DECIMALS
    }

    pub fn resolution(env: Env) -> u32 {
        rules(&env).resolution
    }

    /// What every source of `asset` says now. Empty for an unknown asset.
    pub fn answers(env: Env, asset: Asset) -> Vec<Answer> {
        let mut out = Vec::new(&env);
        for source in sources(&env, &rules(&env), &asset).iter() {
            let answer = ask(&env, &source);
            let counted = answer.is_some();
            let PriceData { price, timestamp } = answer.unwrap_or(PriceData {
                price: 0,
                timestamp: 0,
            });
            out.push_back(Answer {
                provider: source.provider,
                counted,
                price,
                timestamp,
            });
        }
        out
    }

    /// The median, or nothing when the sources are too few or too far apart.
    /// Its time is that of the newest answer: every source has already been
    /// held to its own age limit, and slow feeds would make a good price look
    /// stale to the reader.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        env.storage().instance().extend_ttl(THRESHOLD, BUMP);
        let rules = rules(&env);
        let (mut prices, mut names, mut newest) = (Vec::new(&env), Vec::new(&env), 0);
        for source in sources(&env, &rules, &asset).iter() {
            if let Some(p) = ask(&env, &source) {
                insert(&mut prices, p.price);
                newest = p.timestamp.max(newest);
                names.push_back(source.provider);
            }
        }
        if providers(&env, names.iter()) < rules.min_providers {
            return None;
        }
        let (low, high) = (prices.first()?, prices.last()?);
        // The spread is measured from the lowest price.
        if (high - low).checked_mul(MAX_BPS as i128)?
            > low.checked_mul(rules.max_spread_bps as i128)?
        {
            return None;
        }
        Some(PriceData {
            price: median(&prices)?,
            timestamp: newest,
        })
    }

    /// The guarded price, then the earlier rounds of the first source, newest
    /// first. Nothing when the guarded price is refused.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let now = Self::lastprice(env.clone(), asset.clone())?;
        let first = sources(&env, &rules(&env), &asset).first()?;
        let Feed::Sep40(oracle, name) = first.feed else {
            return None;
        };
        let rounds = Sep40Client::new(&env, &oracle)
            .try_prices(&name, &records.saturating_add(1))
            .ok()?
            .ok()??;
        let mut out = Vec::from_array(&env, [now.clone()]);
        for r in rounds.iter().filter(|r| r.timestamp < now.timestamp) {
            if out.len() >= records {
                break;
            }
            out.push_back(PriceData {
                price: scale(r.price, first.decimals)?,
                timestamp: r.timestamp,
            });
        }
        Some(out)
    }
}

fn rules(env: &Env) -> Rules {
    env.storage().instance().get(&Key::Rules).unwrap()
}

fn sources(env: &Env, rules: &Rules, asset: &Asset) -> Vec<Source> {
    match asset {
        Asset::Other(code) => rules.assets.get(code.clone()),
        Asset::Stellar(_) => None,
    }
    .unwrap_or(Vec::new(env))
}

/// One source's price at [`DECIMALS`], if the feed works and is fresh. A feed
/// that fails must not take the others down with it.
fn ask(env: &Env, source: &Source) -> Option<PriceData> {
    let (price, timestamp) = match &source.feed {
        Feed::Sep40(oracle, name) => {
            let p = Sep40Client::new(env, oracle)
                .try_lastprice(name)
                .ok()?
                .ok()??;
            (p.price, p.timestamp)
        }
        Feed::Chainlink(proxy, id) => {
            let r = ChainlinkClient::new(env, proxy)
                .try_latest_round(id, &source.decimals)
                .ok()?
                .ok()?;
            (r.answer.to_i128()?, r.timestamp)
        }
    };
    let now = env.ledger().timestamp();
    let fresh = timestamp <= now && now - timestamp <= source.max_age;
    let price = scale(price, source.decimals)?;
    (fresh && price > 0).then_some(PriceData { price, timestamp })
}

fn scale(price: i128, decimals: u32) -> Option<i128> {
    if decimals <= DECIMALS {
        price.checked_mul(10i128.pow(DECIMALS - decimals))
    } else {
        Some(price / 10i128.pow(decimals - DECIMALS))
    }
}

/// How many different names there are.
fn providers(env: &Env, names: impl Iterator<Item = Symbol>) -> u32 {
    let mut seen = Map::new(env);
    for name in names {
        seen.set(name, ());
    }
    seen.len()
}

fn insert(sorted: &mut Vec<i128>, value: i128) {
    let at = sorted.iter().take_while(|v| *v <= value).count() as u32;
    sorted.insert(at, value);
}

/// The middle value, or the mean of the two middle ones, rounded down.
fn median(sorted: &Vec<i128>) -> Option<i128> {
    let n = sorted.len();
    let upper = sorted.get(n / 2)?;
    if n % 2 == 1 {
        return Some(upper);
    }
    let lower = sorted.get(n / 2 - 1)?;
    Some(lower + (upper - lower) / 2)
}
