//! The contract that the integration guide shows, run as it is printed there.
mod common;
#[allow(dead_code)]
#[path = "../../../examples/financier.rs"]
mod financier;
use common::*;
use financier::{Financier, FinancierClient};
use pledge_registry::Error;
use soroban_sdk::{token::StellarAssetClient, BytesN};

const ADVANCE: i128 = 900 * UNIT;

fn deploy(w: &World) -> FinancierClient<'static> {
    deploy_for(w, true)
}
fn deploy_for(w: &World, test_ok: bool) -> FinancierClient<'static> {
    let id = w.env.register(Financier, (&w.other, &w.id, test_ok));
    StellarAssetClient::new(&w.env, &w.usdc).mint(&id, &(10 * ADVANCE));
    FinancierClient::new(&w.env, &id)
}

fn offer(w: &World, key: &BytesN<32>, to: &FinancierClient) {
    w.reg.ask(
        &w.seller,
        key,
        &Some(pledge_registry::Ask {
            token: w.usdc.clone(),
            min_advance: ADVANCE,
            expires: NOW + DAY,
            financier: Some(to.address.clone()),
        }),
    )
}

#[test]
fn the_guides_contract_buys_an_invoice_once() {
    let w = World::new();
    let (first, second) = (deploy(&w), deploy(&w));
    let key = w
        .reg
        .register(&w.seller, &w.qr(&Qr::default()), &(NOW + 60 * DAY));
    // Without an offer that names it, the contract can take nothing.
    assert_eq!(
        first.try_buy(&key, &ADVANCE, &w.usdc).unwrap_err().unwrap(),
        Error::NotOffered.into()
    );
    offer(&w, &key, &first);
    first.buy(&key, &ADVANCE, &w.usdc);
    assert_eq!(w.balance(&w.seller), ADVANCE);
    assert_eq!(w.reg.owner_of(&key), Some(first.address.clone()));
    assert_eq!(
        second
            .try_buy(&key, &ADVANCE, &w.usdc)
            .unwrap_err()
            .unwrap(),
        Error::AlreadyPledged.into()
    );
    assert_eq!(w.balance(&second.address), 10 * ADVANCE);

    // The buyer pays the contract, and its manager can take the money out.
    let owed = w.reg.record(&key).unwrap().owed;
    StellarAssetClient::new(&w.env, &w.usdc).mint(&w.buyer, &owed);
    w.reg.pay(&w.buyer, &key, &owed, &w.usdc);
    assert_eq!(w.balance(&first.address), 9 * ADVANCE + owed);
    let before = w.balance(&w.other);
    first.withdraw(&w.other, &owed, &w.usdc);
    assert_eq!(w.balance(&w.other) - before, owed);
    assert_eq!(w.balance(&first.address), 9 * ADVANCE);
}

#[test]
fn with_real_money_the_guides_contract_refuses_a_test_invoice() {
    let w = World::new();
    let app = deploy_for(&w, false);
    let key = w
        .reg
        .register(&w.seller, &w.qr(&Qr::default()), &(NOW + 60 * DAY));
    offer(&w, &key, &app);
    assert!(app.try_buy(&key, &ADVANCE, &w.usdc).is_err());
    assert_eq!(w.balance(&app.address), 10 * ADVANCE);
    assert_eq!(w.reg.owner_of(&key), None);
}

#[test]
fn only_its_manager_spends_the_guides_contracts_money() {
    let w = World::new();
    let app = deploy(&w);
    let key = w
        .reg
        .register(&w.seller, &w.qr(&Qr::default()), &(NOW + 60 * DAY));
    w.env.set_auths(&[]);
    assert!(app.try_buy(&key, &ADVANCE, &w.usdc).is_err());
    assert!(app.try_withdraw(&w.seller, &1, &w.usdc).is_err());
    assert_eq!(w.balance(&app.address), 10 * ADVANCE);
}
