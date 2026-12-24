//! A lending app written against the register's interface alone, with and
//! without the shared list.
mod common;
use common::*;
use example_lender::{Closed, Error as AppError, Lender, LenderClient, Terms};
use pledge_registry::{Error, Status};
use soroban_sdk::{
    symbol_short,
    testutils::{AuthorizedFunction, Events, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    BytesN, Event, IntoVal,
};

/// What the buyer owes on `Qr::default()`: 100,000 rupees at 0.012 dollars, and
/// the 80% of it that a financier may advance.
const FACE: i128 = 1_200 * UNIT;
const ADVANCE: i128 = 960 * UNIT;
const CASH: i128 = 10_000 * UNIT;
/// 1% of the advance for 30 days.
const FEE_30_DAYS: i128 = ADVANCE / 100;

fn terms(w: &World, shared: bool) -> Terms {
    Terms {
        manager: w.other.clone(),
        register: w.id.clone(),
        token: w.usdc.clone(),
        shared,
        fee_bps: 100,
        max_advance: ADVANCE,
    }
}

fn app(w: &World, shared: bool) -> LenderClient<'static> {
    let id = w.env.register(Lender, (terms(w, shared),));
    StellarAssetClient::new(&w.env, &w.usdc).mint(&id, &CASH);
    LenderClient::new(&w.env, &id)
}

fn invoice(w: &World) -> BytesN<32> {
    w.reg
        .register(&w.seller, &w.qr(&Qr::default()), &(NOW + 60 * DAY))
}

fn after(w: &World, days: u64) {
    w.env.ledger().with_mut(|l| l.timestamp = NOW + days * DAY);
}

/// What the app announced when the last call closed a deal, and how many
/// payments that call made.
fn closed(w: &World, a: &LenderClient, key: &BytesN<32>, fee: i128, rest: i128) -> usize {
    let all = w.env.events().all();
    let closed = Closed {
        key: key.clone(),
        fee,
        rest,
    };
    assert_eq!(
        all.filter_by_contract(&a.address).events().last(),
        Some(&closed.to_xdr(&w.env, &a.address))
    );
    all.filter_by_contract(&w.usdc).events().len()
}

#[test]
fn without_the_register_two_apps_pay_for_one_invoice() {
    let w = World::new();
    let (a, b) = (app(&w, false), app(&w, false));
    let key = invoice(&w);
    assert_eq!(a.sell(&w.seller, &key, &1), ADVANCE);
    // Each app looks at its own list, and the invoice is genuine.
    assert_eq!(
        a.try_sell(&w.seller, &key, &1),
        Err(Ok(AppError::AlreadyBought))
    );
    assert_eq!(b.sell(&w.seller, &key, &1), ADVANCE);
    assert_eq!(w.balance(&w.seller), 2 * ADVANCE);
    assert_eq!(w.balance(&a.address), CASH - ADVANCE);
    assert_eq!(w.balance(&b.address), CASH - ADVANCE);
}

#[test]
fn with_the_register_the_second_app_keeps_its_money() {
    let w = World::new();
    let (a, b) = (app(&w, true), app(&w, true));
    let key = invoice(&w);
    assert_eq!(a.sell(&w.seller, &key, &1), ADVANCE);
    assert_eq!(w.reg.owner_of(&key), Some(a.address.clone()));
    assert!(b.try_sell(&w.seller, &key, &1).is_err());
    assert_eq!(w.balance(&w.seller), ADVANCE);
    assert_eq!(w.balance(&b.address), CASH);
    assert_eq!(b.deal(&key), None);
    assert_eq!((b.book().deals, b.book().advanced), (0, 0));
    assert_eq!((a.book().deals, a.book().advanced), (1, ADVANCE));
}

#[test]
fn the_register_protects_only_the_apps_that_use_it() {
    let w = World::new();
    let (alone, shared) = (app(&w, false), app(&w, true));
    let key = invoice(&w);
    // It bought first and told nobody, so the next app cannot know.
    alone.sell(&w.seller, &key, &1);
    shared.sell(&w.seller, &key, &1);
    w.reg.pay(&w.buyer, &key, &FACE, &w.usdc);
    // The buyer's money went to the app on record. The other one gets nothing.
    assert_eq!(alone.try_settle(&key), Err(Ok(AppError::NotPaid)));
    assert_eq!(w.balance(&alone.address), CASH - ADVANCE);
    shared.settle(&key);
    assert_eq!(w.balance(&shared.address), CASH + FEE_30_DAYS / 30);
}

/// An app without the register can still end up as the owner on record: anyone who holds an invoice may hand it over. What the
/// register counts as paid went to the owners before it.
#[test]
fn an_app_on_its_own_never_pays_out_what_others_received() {
    let w = World::new();
    let a = app(&w, false);
    let key = invoice(&w);
    a.sell(&w.seller, &key, &1);
    // The seller sells the same invoice to a friend for one unit, and the friend pays itself.
    let friend = &w.factor;
    w.reg.ask(&w.seller, &key, &w.terms(1));
    w.reg.pledge(
        friend,
        &key,
        &1,
        &w.usdc,
        &pledge_registry::Level::GovSigned,
    );
    w.reg.pay(friend, &key, &(FACE - 1), &w.usdc);
    w.reg.transfer_pledge(friend, &key, &a.address);
    w.reg.pay(friend, &key, &1, &w.usdc);
    assert_eq!(w.reg.owner_of(&key), Some(a.address.clone()));
    assert_eq!(a.try_settle(&key), Err(Ok(AppError::NotPaid)));
    // Buying the invoice back costs the seller the whole price, whatever the friend was paid.
    StellarAssetClient::new(&w.env, &w.usdc).mint(&w.seller, &CASH);
    assert_eq!(a.buy_back(&key), ADVANCE + FEE_30_DAYS / 30);
    assert_eq!(w.balance(&a.address), CASH + FEE_30_DAYS / 30 + 1);
}

#[test]
fn the_seller_gets_the_rest_when_the_buyer_pays() {
    let w = World::new();
    let a = app(&w, true);
    let key = invoice(&w);
    a.sell(&w.seller, &key, &1);
    assert_eq!(a.try_settle(&key), Err(Ok(AppError::NotPaid)));
    // The first of 45 days counts from the moment it begins.
    after(&w, 44);
    let fee = FEE_30_DAYS * 45 / 30;
    assert_eq!(a.fee_now(&key), fee);
    let before = w.balance(&w.buyer);
    assert_eq!(a.pay(&w.buyer, &key), FACE - ADVANCE - fee);
    assert_eq!(w.balance(&w.buyer), before - FACE);
    assert_eq!(w.balance(&w.seller), FACE - fee);
    assert_eq!(w.balance(&a.address), CASH + fee);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::Paid);
    // Nobody is paid twice, and a closed deal stays on the app's list.
    assert_eq!(a.try_settle(&key), Err(Ok(AppError::NoDeal)));
    assert_eq!(a.try_buy_back(&key), Err(Ok(AppError::NoDeal)));
    assert_eq!(a.try_fee_now(&key), Err(Ok(AppError::NoDeal)));
    assert_eq!(
        a.try_sell(&w.seller, &key, &1),
        Err(Ok(AppError::AlreadyBought))
    );
}

#[test]
fn a_payment_at_the_register_is_shared_out_by_anyone() {
    let w = World::new();
    let a = app(&w, true);
    let key = invoice(&w);
    a.sell(&w.seller, &key, &1);
    w.reg.pay(&w.buyer, &key, &(FACE / 2), &w.usdc);
    assert_eq!(a.try_settle(&key), Err(Ok(AppError::NotPaid)));
    w.reg.pay(&w.buyer, &key, &FACE, &w.usdc);
    let fee = FEE_30_DAYS / 30;
    w.env.set_auths(&[]);
    assert_eq!(a.settle(&key), FACE - ADVANCE - fee);
    assert_eq!(w.balance(&w.seller), FACE - fee);
    assert_eq!(w.balance(&a.address), CASH + fee);
}

/// The fee can never take more than the buyer paid.
#[test]
fn a_very_late_payment_leaves_the_seller_nothing_and_costs_it_nothing() {
    let w = World::new();
    let a = app(&w, true);
    let key = invoice(&w);
    a.sell(&w.seller, &key, &1);
    after(&w, 30 * 40);
    assert!(a.fee_now(&key) > FACE - ADVANCE);
    assert_eq!(a.pay(&w.buyer, &key), 0);
    // The buyer's payment is the only one: the app does not send nothing.
    assert_eq!(closed(&w, &a, &key, FACE - ADVANCE, 0), 1);
    assert_eq!(w.balance(&w.seller), ADVANCE);
    assert_eq!(w.balance(&a.address), CASH + FACE - ADVANCE);
}

#[test]
fn the_seller_can_buy_the_invoice_back() {
    let w = World::new();
    let a = app(&w, true);
    let key = invoice(&w);
    a.sell(&w.seller, &key, &1);
    StellarAssetClient::new(&w.env, &w.usdc).mint(&w.seller, &CASH);
    after(&w, 89);
    let price = ADVANCE + 3 * FEE_30_DAYS;
    assert_eq!(a.buy_back(&key), price);
    let who_signed = w.env.auths();
    assert_eq!(closed(&w, &a, &key, 3 * FEE_30_DAYS, 0), 1);
    let (who, call) = &who_signed[0];
    assert_eq!(who, &w.seller);
    assert!(
        matches!(&call.function, AuthorizedFunction::Contract((id, name, _)) if *id == a.address && *name == symbol_short!("buy_back"))
    );
    assert_eq!(w.balance(&a.address), CASH + 3 * FEE_30_DAYS);
    assert_eq!(w.reg.owner_of(&key), Some(w.seller.clone()));
    // The buyer now pays the seller, and the app is owed nothing more.
    let before = w.balance(&w.seller);
    w.reg.pay(&w.buyer, &key, &FACE, &w.usdc);
    assert_eq!(w.balance(&w.seller), before + FACE);
    assert_eq!(a.try_settle(&key), Err(Ok(AppError::NoDeal)));
}

#[test]
fn what_the_buyer_paid_counts_towards_buying_back() {
    let w = World::new();
    let a = app(&w, true);
    let key = invoice(&w);
    let fee = FEE_30_DAYS / 30;
    a.sell(&w.seller, &key, &1);
    // More than the app is owed, so the app returns the difference.
    w.reg
        .pay(&w.buyer, &key, &(ADVANCE + fee + 7 * UNIT), &w.usdc);
    assert_eq!(a.buy_back(&key), -7 * UNIT);
    assert_eq!(closed(&w, &a, &key, fee, 7 * UNIT), 1);
    assert_eq!(w.balance(&a.address), CASH + fee);
    assert_eq!(w.balance(&w.seller), ADVANCE + 7 * UNIT);

    let second = w.reg.register(
        &w.seller,
        &w.qr(&Qr {
            number: 2,
            ..Qr::default()
        }),
        &(NOW + 60 * DAY),
    );
    a.sell(&w.seller, &second, &1);
    // Exactly what the app is owed: no money moves, only the claim.
    w.reg.pay(&w.buyer, &second, &(ADVANCE + fee), &w.usdc);
    let held = w.balance(&a.address);
    assert_eq!(a.buy_back(&second), 0);
    assert_eq!(closed(&w, &a, &second, fee, 0), 0);
    assert_eq!(w.balance(&a.address), held);
    assert_eq!(w.reg.owner_of(&second), Some(w.seller.clone()));
}

#[test]
fn a_seller_whose_buyer_won_a_dispute_can_still_repay() {
    let w = World::new();
    let a = app(&w, true);
    let key = invoice(&w);
    w.reg.bind(
        &w.buyer,
        &pledge_registry::Jurisdiction::India,
        &w.hash_id(BUYER_ID),
    );
    a.sell(&w.seller, &key, &1);
    StellarAssetClient::new(&w.env, &w.usdc).mint(&w.seller, &CASH);
    w.reg.dispute(&w.buyer, &key, &symbol_short!("FAKE"));
    // Until the dispute is decided, the claim cannot change hands.
    assert!(a.try_buy_back(&key).is_err());
    w.reg.resolve(&key, &true);
    assert_eq!(a.buy_back(&key), ADVANCE + FEE_30_DAYS / 30);
    assert_eq!(w.balance(&a.address), CASH + FEE_30_DAYS / 30);
}

#[test]
fn an_app_on_its_own_can_only_be_repaid_by_the_seller() {
    let w = World::new();
    let a = app(&w, false);
    let key = invoice(&w);
    a.sell(&w.seller, &key, &1);
    assert_eq!(w.reg.owner_of(&key), None);
    assert!(a.try_pay(&w.buyer, &key).is_err());
    StellarAssetClient::new(&w.env, &w.usdc).mint(&w.seller, &CASH);
    assert_eq!(a.buy_back(&key), ADVANCE + FEE_30_DAYS / 30);
    assert_eq!(w.balance(&a.address), CASH + FEE_30_DAYS / 30);
}

#[test]
fn only_the_seller_of_a_signed_invoice_gets_money() {
    let w = World::new();
    for shared in [true, false] {
        let a = app(&w, shared);
        let unknown = BytesN::from_array(&w.env, &[9; 32]);
        assert_eq!(
            a.try_sell(&w.seller, &unknown, &1),
            Err(Ok(AppError::NotRegistered))
        );
        // The buyer signed for this one, but no government did.
        let weak = w.ack(1 + shared as u8, 10_000);
        assert_eq!(
            a.try_sell(&w.seller, &weak, &1),
            Err(Ok(AppError::NotProven))
        );
        assert_eq!(w.balance(&a.address), CASH);
    }
    let a = app(&w, false);
    let key = invoice(&w);
    assert_eq!(a.try_sell(&w.buyer, &key, &1), Err(Ok(AppError::NotProven)));
    let small = w.env.register(
        Lender,
        (Terms {
            max_advance: ADVANCE - 1,
            ..terms(&w, false)
        },),
    );
    assert_eq!(
        LenderClient::new(&w.env, &small).try_sell(&w.seller, &key, &1),
        Err(Ok(AppError::TooLarge))
    );
    // The seller must sign for the sale itself.
    w.env.set_auths(&[]);
    assert!(a.try_sell(&w.seller, &key, &1).is_err());
}

#[test]
fn an_invoice_sold_directly_is_refused_by_the_app() {
    let w = World::new();
    let a = app(&w, true);
    let key = invoice(&w);
    w.reg.ask(&w.seller, &key, &w.terms(1));
    w.reg.pledge(
        &w.factor,
        &key,
        &ADVANCE,
        &w.usdc,
        &pledge_registry::Level::GovSigned,
    );
    assert!(a.try_sell(&w.seller, &key, &1).is_err());
    assert_eq!(w.balance(&a.address), CASH);
    assert_eq!(
        w.reg.try_ask(&w.seller, &key, &w.terms(1)),
        Err(Ok(Error::AlreadyPledged))
    );
}

/// The seller signs before the transaction runs. Its approval names every inner
/// call with its arguments, so none of them may depend on the time or the rate.
#[test]
fn the_sellers_approval_holds_when_the_time_and_the_rate_move() {
    let w = World::new();
    let a = app(&w, true);
    let key = invoice(&w);
    let least = ADVANCE - 10 * UNIT;
    let offer = pledge_registry::Ask {
        token: w.usdc.clone(),
        min_advance: least,
        expires: NOW + 60 * DAY,
        financier: Some(a.address.clone()),
    };
    w.oracle.set_fixed(
        &mock_oracle::Asset::Other(symbol_short!("INR")),
        &1_195_000_000_000,
    );
    after(&w, 1);
    let paid = a
        .mock_auths(&[MockAuth {
            address: &w.seller,
            invoke: &MockAuthInvoke {
                contract: &a.address,
                fn_name: "sell",
                args: (&w.seller, &key, least).into_val(&w.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &w.id,
                    fn_name: "ask",
                    args: (&w.seller, &key, Some(offer)).into_val(&w.env),
                    sub_invokes: &[],
                }],
            },
        }])
        .sell(&w.seller, &key, &least);
    assert!(least < paid && paid < ADVANCE);
    assert_eq!(w.balance(&w.seller), paid);
}

#[test]
fn an_overdue_invoice_or_a_low_price_is_refused() {
    let w = World::new();
    for shared in [true, false] {
        let a = app(&w, shared);
        let number = 2 + shared as u32;
        let key = w.reg.register(
            &w.seller,
            &w.qr(&Qr {
                number,
                ..Qr::default()
            }),
            &(NOW + DAY),
        );
        assert_eq!(
            a.try_sell(&w.seller, &key, &(ADVANCE + 1)),
            Err(Ok(AppError::TooSmall))
        );
        w.env.ledger().with_mut(|l| l.timestamp = NOW + DAY);
        assert_eq!(
            a.try_sell(&w.seller, &key, &1),
            Err(Ok(AppError::AlreadyDue))
        );
        w.env.ledger().with_mut(|l| l.timestamp = NOW + DAY - 1);
        assert_eq!(a.sell(&w.seller, &key, &ADVANCE), ADVANCE);
        w.env.ledger().with_mut(|l| l.timestamp = NOW);
    }
}

#[test]
fn an_empty_app_takes_nothing() {
    let w = World::new();
    let a = app(&w, true);
    let key = invoice(&w);
    a.withdraw(&w.other, &CASH);
    assert_eq!(w.env.auths()[0].0, w.other);
    assert!(a.try_sell(&w.seller, &key, &1).is_err());
    // The lock was undone with the payment that failed.
    assert!(w.reg.is_free(&key));
    assert_eq!(a.book().deals, 0);
}

#[test]
fn terms_that_make_no_sense_are_refused() {
    let w = World::new();
    let make = |fee_bps, max_advance| {
        let t = Terms {
            fee_bps,
            max_advance,
            ..terms(&w, true)
        };
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            w.env.register(Lender, (t,));
        }))
    };
    assert!(make(10_001, 1).is_err());
    assert!(make(100, 0).is_err());
    assert!(make(10_000, 1).is_ok());
    let a = app(&w, true);
    assert_eq!(a.terms(), terms(&w, true));
}
