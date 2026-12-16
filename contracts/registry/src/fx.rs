//! Converts invoice amounts to tokens with guarded oracle prices.
use crate::{
    errors::Error,
    types::{Config, Feed},
};
use soroban_sdk::{contractclient, contracttype, symbol_short, Address, Env, Symbol, Vec};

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

/// The part of SEP-40 the registry reads.
#[contractclient(name = "OracleClient")]
pub trait Oracle {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
}

/// Decimals of every price inside this module.
pub const SCALE: u32 = 14;
const BPS: i128 = 10_000;

/// Converts `face`, in hundredths of `currency`, to units of `token`.
pub fn to_token(
    env: &Env,
    config: &Config,
    face: i128,
    currency: &Symbol,
    token: &Address,
) -> Result<i128, Error> {
    let info = config.tokens.get(token.clone()).ok_or(Error::Unsupported)?;
    let (from, to) = if *currency == info.currency {
        (1, 1)
    } else {
        (
            usd_price(env, config, currency)?,
            usd_price(env, config, &info.currency)?,
        )
    };
    // Rounds down, in the buyer's favour by less than one token unit.
    face.checked_mul(from)
        .and_then(|n| n.checked_mul(10i128.pow(info.decimals)))
        .map(|n| n / (to * 100))
        .ok_or(Error::BadAmount)
}

pub fn max_advance(config: &Config, face_in_token: i128) -> i128 {
    // Dividing first cannot overflow; the remainder keeps the result exact.
    let bps = config.advance_bps as i128;
    face_in_token / BPS * bps + face_in_token % BPS * bps / BPS
}

fn usd_price(env: &Env, config: &Config, currency: &Symbol) -> Result<i128, Error> {
    if *currency == symbol_short!("USD") {
        return Ok(10i128.pow(SCALE));
    }
    let feed = config
        .feeds
        .get(currency.clone())
        .ok_or(Error::Unsupported)?;
    let asset = Asset::Other(currency.clone());
    let price = latest(env, config, &feed.oracle, &asset)?;
    // A single round can be manipulated or wrong, so it must sit close to the
    // average of the rounds before it, and to the second source if there is one.
    let reference = average_before(env, config, &feed, &asset, price.timestamp)?;
    check_deviation(config, price.price, reference)?;
    if let Some(second) = &feed.second {
        let other = latest(env, config, second, &asset)?;
        check_deviation(config, price.price, other.price)?;
    }
    price
        .price
        .checked_mul(10i128.pow(SCALE - feed.decimals))
        .ok_or(Error::BadAmount)
}

fn latest(env: &Env, config: &Config, oracle: &Address, asset: &Asset) -> Result<PriceData, Error> {
    let p = OracleClient::new(env, oracle)
        .lastprice(asset)
        .ok_or(Error::OracleStale)?;
    let age = env.ledger().timestamp().saturating_sub(p.timestamp);
    if p.price <= 0 || age > config.max_price_age {
        return Err(Error::OracleStale);
    }
    Ok(p)
}

fn average_before(
    env: &Env,
    config: &Config,
    feed: &Feed,
    asset: &Asset,
    latest: u64,
) -> Result<i128, Error> {
    let rounds = OracleClient::new(env, &feed.oracle)
        .prices(asset, &(config.price_rounds + 1))
        .ok_or(Error::OracleStale)?;
    let (mut sum, mut n) = (0i128, 0i128);
    for p in rounds.iter().filter(|p| p.timestamp < latest) {
        sum = sum.checked_add(p.price).ok_or(Error::BadAmount)?;
        n += 1;
    }
    if n < config.price_rounds as i128 || sum <= 0 {
        return Err(Error::OracleStale);
    }
    Ok(sum / n)
}

fn check_deviation(config: &Config, price: i128, reference: i128) -> Result<(), Error> {
    let gap = (price - reference)
        .abs()
        .checked_mul(BPS)
        .ok_or(Error::BadAmount)?;
    if gap / reference > config.max_deviation_bps as i128 {
        return Err(Error::OracleDeviation);
    }
    Ok(())
}
