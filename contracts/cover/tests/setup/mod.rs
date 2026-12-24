//! A cover pool on the real register and passport.
#![allow(dead_code, unused_imports)]
#[path = "../../../registry/tests/common/mod.rs"]
mod common;
pub use common::*;
use pledge_cover::CoverPool;
pub use pledge_cover::{CoverPoolClient, Error, Rules, State, Subject};
use pledge_passport::{Passport, PassportClient};
pub use pledge_registry::{Jurisdiction, Level};
pub use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    Address, BytesN,
};

/// What the buyer owes on a 100,000 INR invoice at the mock rate.
pub const OWED: i128 = 1_200 * UNIT;
/// What the financier paid for it.
pub const ADVANCE: i128 = 800 * UNIT;
pub const SECOND_ID: &str = "29CCCCC0000C1ZT";
pub const POOL: i128 = 10_000 * UNIT;
/// 90% of the advance.
pub const COVERED: i128 = 720 * UNIT;

pub struct Setup {
    pub w: World,
    pub p: PassportClient<'static>,
    pub c: CoverPoolClient<'static>,
}

pub fn rules(w: &World, passport: &Address) -> Rules {
    Rules {
        registry: w.id.clone(),
        passport: passport.clone(),
        asset: w.usdc.clone(),
        allow_test_keys: true,
        cover_bps: 9_000,
        min_advance_bps: 5_000,
        base_rate_bps: 300,
        min_rate_bps: 100,
        max_rate_bps: 1_500,
        on_time_credit_bps: 50,
        late_charge_bps: 400,
        closing: 7 * DAY,
        wait: 30 * DAY,
        claim_window: 60 * DAY,
        max_term_days: 120,
        max_reserve_bps: 5_000,
        max_party_bps: 10_000,
        max_party: POOL,
        unnamed_parties: 2,
        min_cover: UNIT,
    }
}

pub fn setup() -> Setup {
    setup_with(|r| r)
}

/// A pool with 10,000 USDC from `w.other`.
pub fn setup_with(change: impl Fn(Rules) -> Rules) -> Setup {
    let w = World::new();
    w.env.cost_estimate().budget().reset_unlimited();
    let arguments = (&w.id, w.hash_id("URP"), 0u64);
    let p = PassportClient::new(&w.env, &w.env.register(Passport, arguments));
    let rules = change(rules(&w, &p.address));
    let c = CoverPoolClient::new(&w.env, &w.env.register(CoverPool, (&rules,)));
    c.deposit(&w.other, &POOL, &w.other, &0);
    Setup { w, p, c }
}

impl Setup {
    /// What the shares of `who` would pay now.
    pub fn worth(&self, who: &Address) -> i128 {
        self.c.convert_to_assets(&self.c.balance(who))
    }

    /// Takes out everything `who` has in the pool.
    pub fn leave(&self, who: &Address) -> i128 {
        self.c.redeem(&self.c.balance(who), who, who, &0)
    }

    /// A new account with `amount` USDC.
    pub fn person(&self, amount: i128) -> Address {
        let who = Address::generate(&self.w.env);
        StellarAssetClient::new(&self.w.env, &self.w.usdc).mint(&who, &amount);
        who
    }
}

/// A government-signed test invoice, due in `days` from now, financed by
/// `w.factor`.
pub fn financed(w: &World, n: u32, days: u64) -> BytesN<32> {
    let qr = Qr {
        number: n,
        ..Qr::default()
    };
    sold(w, &w.seller, &qr, days, ADVANCE)
}

/// The same for any seller, document and advance.
pub fn sold(w: &World, seller: &Address, qr: &Qr, days: u64, advance: i128) -> BytesN<32> {
    let now = w.env.ledger().timestamp();
    let key = w.reg.register(seller, &w.qr(qr), &(now + days * DAY));
    let mut terms = w.terms(1).unwrap();
    terms.expires = now + 7 * DAY;
    w.reg.ask(seller, &key, &Some(terms));
    w.reg
        .pledge(&w.factor, &key, &advance, &w.usdc, &Level::Unverified);
    key
}

pub fn later(w: &World, days: u64) {
    w.env.ledger().with_mut(|l| l.timestamp += days * DAY);
}
