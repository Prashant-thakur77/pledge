//! A vault on the real register.
#![allow(dead_code, unused_imports)]
#[path = "../../../registry/tests/common/mod.rs"]
mod common;
pub use common::*;
pub use pledge_registry::{Ask, Jurisdiction, Status};
pub use pledge_vault::{Error, Policy, Vault, VaultClient};
pub use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    Address, BytesN,
};

/// What the buyer owes on a 100,000 INR invoice at the mock rate.
pub const OWED: i128 = 1_200 * UNIT;
pub const POOL: i128 = 10_000 * UNIT;
pub const OTHER_SELLER_ID: &str = "29CCCCC0000C1ZT";

pub fn policy(w: &World) -> Policy {
    Policy {
        registry: w.id.clone(),
        asset: w.usdc.clone(),
        min_advance: UNIT,
        min_advance_bps: 5_000,
        max_advance_bps: 8_000,
        max_seller_bps: 2_500,
        max_seller: POOL,
        max_term_days: 120,
        allow_test_keys: true,
    }
}

pub fn vault_with(w: &World, p: &Policy) -> VaultClient<'static> {
    w.env.cost_estimate().budget().reset_unlimited();
    let id = w.env.register(Vault, (p,));
    VaultClient::new(&w.env, &id)
}

/// A vault with 10,000 USDC from one depositor, `w.other`.
pub fn funded(w: &World, p: &Policy) -> VaultClient<'static> {
    let v = vault_with(w, p);
    v.deposit(&w.other, &POOL, &w.other, &0);
    v
}

/// The account bound to a seller's tax number, bound now if there is none.
pub fn seller_account(w: &World, id: &str) -> Address {
    if id == SELLER_ID {
        return w.seller.clone();
    }
    let hash = w.hash_id(id);
    w.reg
        .binding(&Jurisdiction::India, &hash)
        .unwrap_or_else(|| {
            let a = Address::generate(&w.env);
            w.reg.bind(&a, &Jurisdiction::India, &hash);
            a
        })
}

/// A government-signed document over `inr` rupees.
pub fn qr(number: u32, inr: &str) -> Qr {
    Qr {
        number,
        total: inr.into(),
        ..Qr::default()
    }
}

/// An invoice due in `days`, registered by the seller its document names.
pub fn invoice(w: &World, qr: &Qr, days: u64) -> BytesN<32> {
    let who = seller_account(w, qr.seller);
    let due = w.env.ledger().timestamp() + days * DAY;
    w.reg.register(&who, &w.qr(qr), &due)
}

pub fn offer(w: &World, key: &BytesN<32>, to: Option<&Address>, advance: i128) {
    let seller = w.reg.record(key).unwrap().seller;
    let ask = Ask {
        token: w.usdc.clone(),
        min_advance: advance,
        expires: w.env.ledger().timestamp() + 7 * DAY,
        financier: to.cloned(),
    };
    w.reg.ask(&seller, key, &Some(ask));
}

/// An invoice over 100,000 INR, due in 60 days, offered to the vault.
pub fn offered(w: &World, v: &VaultClient, n: u32, advance: i128) -> BytesN<32> {
    offered_as(w, v, &qr(n, "100000.00"), 60, advance)
}

pub fn offered_as(w: &World, v: &VaultClient, qr: &Qr, days: u64, advance: i128) -> BytesN<32> {
    let key = invoice(w, qr, days);
    offer(w, &key, Some(&v.address), advance);
    key
}

/// Lets `w.buyer` dispute government-signed invoices, which name the buyer
/// by tax identifier.
pub fn bind_buyer(w: &World) {
    w.reg
        .bind(&w.buyer, &Jurisdiction::India, &w.hash_id(BUYER_ID));
}

pub fn later(w: &World, days: u64) {
    w.env.ledger().with_mut(|l| l.timestamp += days * DAY);
}

/// A new account with `amount` USDC.
pub fn person(w: &World, amount: i128) -> Address {
    let who = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.usdc).mint(&who, &amount);
    who
}

/// What the shares of `who` would pay now.
pub fn worth(v: &VaultClient, who: &Address) -> i128 {
    v.convert_to_assets(&v.balance(who))
}

/// Takes out as much as `who` can.
pub fn leave(v: &VaultClient, who: &Address) -> i128 {
    v.redeem(&v.max_redeem(who), who, who, &0)
}
