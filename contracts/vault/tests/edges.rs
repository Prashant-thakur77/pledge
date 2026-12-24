//! Values at the edge of a rule, and the vault's share as an ordinary token.
mod setup;
use setup::*;
use soroban_sdk::{testutils::storage::Persistent as _, token::TokenClient};

#[test]
fn half_of_what_is_owed_is_enough_and_one_unit_less_is_not() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let less = offered(&w, &v, 1, OWED / 2 - 1);
    assert_eq!(v.try_finance(&less), Err(Ok(Error::AdvanceTooLow)));
    let half = offered(&w, &v, 2, OWED / 2);
    assert_eq!(v.finance(&half), OWED / 2);
}

/// What a seller cost the vault, and a debt it gave up on, are read again
/// years later. An entry that nobody touches leaves the ledger.
#[test]
fn each_use_keeps_the_entries_for_another_120_days() {
    const LEDGERS: u32 = 17_280;
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let (first, second) = (
        offered(&w, &v, 1, 700 * UNIT),
        offered(&w, &v, 2, 700 * UNIT),
    );
    v.finance(&first);
    v.finance(&second);
    later(&w, 91);
    w.env
        .ledger()
        .with_mut(|l| l.min_persistent_entry_ttl = 100);
    v.settle(&first);
    let left = || {
        w.env.as_contract(&v.address, || {
            let store = w.env.storage().persistent();
            (
                store.get_ttl(&(w.symbol("Lost"), w.seller.clone())),
                store.get_ttl(&(w.symbol("WrittenOff"), first.clone())),
            )
        })
    };
    assert_eq!(left(), (120 * LEDGERS, 120 * LEDGERS));
    w.env
        .ledger()
        .with_mut(|l| l.sequence_number += 2 * LEDGERS);
    assert_eq!(left(), (118 * LEDGERS, 118 * LEDGERS));
    // The second loss is the same seller's. The first debt gets a payment.
    v.settle(&second);
    w.reg.pay(&w.buyer, &first, &UNIT, &w.usdc);
    v.settle(&first);
    assert_eq!(left(), (120 * LEDGERS, 120 * LEDGERS));
}

#[test]
fn a_share_is_an_ordinary_token() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let t = TokenClient::new(&w.env, &v.address);
    let (friend, spender) = (person(&w, 0), person(&w, 0));
    assert_eq!(v.max_deposit(&friend), i128::MAX);
    let all = t.balance(&w.other);
    t.transfer(&w.other, &friend, &100);
    t.approve(&friend, &spender, &60, &(w.env.ledger().sequence() + 100));
    assert_eq!(t.allowance(&friend, &spender), 60);
    t.burn_from(&spender, &friend, &20);
    assert_eq!(t.allowance(&friend, &spender), 40);
    assert_eq!(t.balance(&friend), 80);
    t.burn(&friend, &30);
    assert_eq!(t.balance(&friend), 50);
    assert_eq!(t.balance(&w.other), all - 100);
}
