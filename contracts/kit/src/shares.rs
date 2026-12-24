//! Shares of a pool's money.
//!
//! One virtual unit of assets and [`VIRTUAL_SHARES`] virtual shares take part
//! in every sum. An attacker who donates to a new pool to spoil the next
//! deposit loses far more than the next depositor does.
use crate::token::supply;
use soroban_sdk::Env;

/// Shares carry this many more decimals than the asset.
pub const OFFSET_DECIMALS: u32 = 3;
const VIRTUAL_SHARES: i128 = 1_000;
const VIRTUAL_ASSETS: i128 = 1;

/// The shares that `assets` buy in a pool worth `total`, rounded down.
///
/// Money that reaches a pool without any share belongs to nobody, for example
/// a debt paid after the last depositor left. The next one gets it.
pub fn for_assets(env: &Env, assets: i128, total: i128) -> i128 {
    match supply(env) {
        0 => assets * VIRTUAL_SHARES,
        supply => assets * (supply + VIRTUAL_SHARES) / (total + VIRTUAL_ASSETS),
    }
}

/// What `shares` are worth in a pool worth `total`, rounded down.
pub fn to_assets(env: &Env, shares: i128, total: i128) -> i128 {
    shares * (total + VIRTUAL_ASSETS) / (supply(env) + VIRTUAL_SHARES)
}
