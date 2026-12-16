//! Another contract finances invoices through the register.
mod common;
use common::*;
use example_pool::{ExamplePool, ExamplePoolClient};
use pledge_registry::{Ask, Error, Level, Status};
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient, Address, BytesN};

const FACE: i128 = 800 * UNIT;

fn pool(w: &World) -> ExamplePoolClient<'static> {
    let manager = Address::generate(&w.env);
    let id = w.env.register(ExamplePool, (&manager, &w.id, &w.usdc));
    StellarAssetClient::new(&w.env, &w.usdc).mint(&id, &(10_000 * UNIT));
    ExamplePoolClient::new(&w.env, &id)
}

/// A government-signed invoice, offered to `financier`.
fn offered_to(w: &World, financier: &Address) -> BytesN<32> {
    let key = w
        .reg
        .register(&w.seller, &w.qr(&Qr::default()), &(NOW + 60 * DAY));
    let ask = Ask {
        financier: Some(financier.clone()),
        ..w.terms(1).unwrap()
    };
    w.reg.ask(&w.seller, &key, &Some(ask));
    key
}

#[test]
fn a_pool_finances_an_invoice_and_collects_the_payment() {
    let w = World::new();
    let pool = pool(&w);
    let key = offered_to(&w, &pool.address);
    let advance = w.reg.quote_max_advance(&key, &w.usdc);
    assert_eq!(pool.finance(&key, &advance), w.seller);
    assert_eq!(w.balance(&w.seller), advance);
    assert_eq!(w.reg.owner_of(&key), Some(pool.address.clone()));

    let before = w.balance(&pool.address);
    let paid = w.reg.pay(&w.buyer, &key, &FACE.max(advance * 2), &w.usdc);
    assert_eq!(w.balance(&pool.address), before + paid);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::Paid);
}

#[test]
fn a_taken_invoice_costs_the_pool_nothing() {
    let w = World::new();
    let pool = pool(&w);
    let key = offered_to(&w, &w.factor);
    let advance = w.reg.quote_max_advance(&key, &w.usdc);
    w.reg
        .pledge(&w.factor, &key, &advance, &w.usdc, &Level::GovSigned);
    let (money, received) = (w.balance(&pool.address), w.balance(&w.seller));
    assert!(pool.try_finance(&key, &advance).is_err());
    assert_eq!(w.balance(&pool.address), money);
    assert_eq!(w.balance(&w.seller), received);
}

#[test]
fn a_second_pool_is_refused_too() {
    let w = World::new();
    let (first, second) = (pool(&w), pool(&w));
    let key = offered_to(&w, &first.address);
    let advance = w.reg.quote_max_advance(&key, &w.usdc);
    first.finance(&key, &advance);
    assert!(second.try_finance(&key, &advance).is_err());
    assert_eq!(
        w.reg.try_ask(&w.seller, &key, &w.terms(1)),
        Err(Ok(Error::AlreadyPledged))
    );
    assert_eq!(w.balance(&second.address), 10_000 * UNIT);
}

#[test]
fn an_inflated_advance_or_weak_proof_is_refused() {
    let w = World::new();
    let pool = pool(&w);
    let key = offered_to(&w, &pool.address);
    let advance = w.reg.quote_max_advance(&key, &w.usdc);
    assert!(pool.try_finance(&key, &(advance * 2)).is_err());
    let weak = w.ack(1, 100_000);
    let ask = Ask {
        financier: Some(pool.address.clone()),
        ..w.terms(1).unwrap()
    };
    w.reg.ask(&w.seller, &weak, &Some(ask));
    assert!(pool.try_finance(&weak, &UNIT).is_err());
    assert!(w.reg.is_free(&key) && w.reg.is_free(&weak));
}
