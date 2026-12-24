//! Values at the edge of a rule, and the pool's share as an ordinary token.
mod setup;
use setup::*;
use soroban_sdk::{testutils::storage::Persistent as _, token::TokenClient};

/// Takes money out until the pool holds `cash`.
fn leave_only(s: &Setup, cash: i128) {
    let out = s.c.total_assets() - cash;
    s.c.redeem(&s.c.convert_to_shares(&out), &s.w.other, &s.w.other, &0);
    assert_eq!(s.c.total_assets(), cash);
}

/// The premium counts towards the money, and the last unit may be set aside.
#[test]
fn the_pool_may_set_aside_exactly_its_share() {
    for (missing, answer) in [(0, Ok(())), (2, Err(Error::PoolFull))] {
        let s = setup();
        let key = financed(&s.w, 1, 60);
        let premium = s.c.quote(&key).premium;
        // Half of the money can be set aside.
        leave_only(&s, 2 * COVERED - premium - missing);
        let got = s.c.try_buy(&s.w.factor, &key, &premium);
        assert_eq!(got.map(|_| ()).map_err(|e| e.unwrap()), answer);
    }
}

#[test]
fn the_smallest_cover_of_the_rules_is_sold() {
    for (least, answer) in [(COVERED, Ok(())), (COVERED + 1, Err(Error::TooSmall))] {
        let s = setup_with(|r| Rules {
            min_cover: least,
            ..r
        });
        let key = financed(&s.w, 1, 60);
        let got = s.c.try_buy(&s.w.factor, &key, &POOL);
        assert_eq!(got.map(|_| ()).map_err(|e| e.unwrap()), answer);
    }
}

#[test]
fn a_seller_may_reach_its_limit_and_not_pass_it_whoever_the_buyers_are() {
    let s = setup_with(|r| Rules {
        max_party: 2 * COVERED,
        ..r
    });
    let w = &s.w;
    let sale = |n: u32, buyer: &'static str| {
        let qr = Qr {
            number: n,
            buyer,
            ..Qr::default()
        };
        sold(w, &w.seller, &qr, 60, ADVANCE)
    };
    // The seller and the first buyer both reach the limit exactly.
    s.c.buy(&w.factor, &sale(1, BUYER_ID), &POOL);
    s.c.buy(&w.factor, &sale(2, BUYER_ID), &POOL);
    let seller = Subject::Seller(w.seller.clone());
    assert_eq!(s.c.exposure(&seller), 2 * COVERED);
    // Another buyer has the whole limit left. The seller has nothing left.
    assert_eq!(
        s.c.try_buy(&w.factor, &sale(3, SECOND_ID), &POOL),
        Err(Ok(Error::PartyLimit))
    );
}

/// What a buyer has paid before a claim is not expected again.
#[test]
fn after_a_claim_the_pool_expects_only_what_is_still_unpaid() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    s.c.buy(&w.factor, &key, &POOL);
    w.reg.pay(&w.buyer, &key, &(200 * UNIT), &w.usdc);
    later(w, 91);
    s.c.claim(&w.factor, &key);
    assert_eq!(s.c.cover(&key).unwrap().owing, OWED - 200 * UNIT);
}

/// Exposure and covers that nobody touches would leave the ledger.
#[test]
fn each_use_keeps_the_entries_for_another_120_days() {
    const LEDGERS: u32 = 17_280;
    let s = setup();
    let w = &s.w;
    w.env
        .ledger()
        .with_mut(|l| l.min_persistent_entry_ttl = 100);
    s.c.buy(&w.factor, &financed(w, 1, 60), &POOL);
    let left = || {
        w.env.as_contract(&s.c.address, || {
            let key = (w.symbol("Exposure"), Subject::Seller(w.seller.clone()));
            w.env.storage().persistent().get_ttl(&key)
        })
    };
    assert_eq!(left(), 120 * LEDGERS);
    w.env
        .ledger()
        .with_mut(|l| l.sequence_number += 2 * LEDGERS);
    assert_eq!(left(), 118 * LEDGERS);
    s.c.buy(&w.factor, &financed(w, 2, 60), &POOL);
    assert_eq!(left(), 120 * LEDGERS);
}

#[test]
fn a_share_is_an_ordinary_token() {
    let s = setup();
    let w = &s.w;
    let t = TokenClient::new(&w.env, &s.c.address);
    let (friend, spender) = (s.person(0), s.person(0));
    // Three more than USDC, which has seven.
    assert_eq!(t.decimals(), 10);
    let all = t.balance(&w.other);
    t.transfer(&w.other, &friend, &100);
    assert_eq!((t.balance(&w.other), t.balance(&friend)), (all - 100, 100));
    assert_eq!(t.allowance(&friend, &spender), 0);
    t.approve(&friend, &spender, &60, &(w.env.ledger().sequence() + 100));
    assert_eq!(t.allowance(&friend, &spender), 60);
    t.transfer_from(&spender, &friend, &w.other, &40);
    assert_eq!(t.balance(&friend), 60);
    assert_eq!(t.allowance(&friend, &spender), 20);
    t.burn_from(&spender, &friend, &20);
    assert_eq!(t.balance(&friend), 40);
    assert_eq!(t.allowance(&friend, &spender), 0);
    t.burn(&friend, &15);
    assert_eq!(t.balance(&friend), 25);
    assert_eq!(t.balance(&w.other), all - 60);
}
