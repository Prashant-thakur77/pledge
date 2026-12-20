//! The cover pool against the real register and passport.
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use pledge_cover::{CoverPool, CoverPoolClient, Error, Rules, State};
use pledge_passport::{Passport, PassportClient};
use pledge_registry::{Jurisdiction, Level, Status};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    token::TokenClient,
    Address, BytesN,
};

/// What the buyer owes on a 100,000 INR invoice at the mock rate.
const OWED: i128 = 1_200 * UNIT;
const POOL: i128 = 10_000 * UNIT;
/// 90% of what is owed.
const COVERED: i128 = 1_080 * UNIT;

struct Setup {
    w: World,
    p: PassportClient<'static>,
    c: CoverPoolClient<'static>,
}

fn rules(w: &World, passport: &Address) -> Rules {
    Rules {
        registry: w.id.clone(),
        passport: passport.clone(),
        asset: w.usdc.clone(),
        cover_bps: 9_000,
        base_rate_bps: 300,
        min_rate_bps: 100,
        max_rate_bps: 1_500,
        on_time_credit_bps: 50,
        late_charge_bps: 400,
        wait: 30 * DAY,
        max_term_days: 120,
        max_reserve_bps: 5_000,
    }
}

/// A pool with 10,000 USDC from `w.other`.
fn setup() -> Setup {
    let w = World::new();
    let p = PassportClient::new(&w.env, &w.env.register(Passport, (&w.id,)));
    let c = CoverPoolClient::new(
        &w.env,
        &w.env.register(CoverPool, (&rules(&w, &p.address),)),
    );
    c.deposit(&w.other, &POOL, &w.other);
    Setup { w, p, c }
}

/// A government-signed test invoice, due in `days` from now, financed by
/// `w.factor`.
fn financed(w: &World, n: u32, days: u64) -> BytesN<32> {
    let qr = Qr {
        number: n,
        ..Qr::default()
    };
    let now = w.env.ledger().timestamp();
    let key = w.reg.register(&w.seller, &w.qr(&qr), &(now + days * DAY));
    let mut terms = w.terms(UNIT).unwrap();
    terms.expires = now + 7 * DAY;
    w.reg.ask(&w.seller, &key, &Some(terms));
    w.reg
        .pledge(&w.factor, &key, &(800 * UNIT), &w.usdc, &Level::Unverified);
    key
}

fn later(w: &World, days: u64) {
    w.env.ledger().with_mut(|l| l.timestamp += days * DAY);
}

fn usdc(w: &World, who: &Address) -> i128 {
    TokenClient::new(&w.env, &w.usdc).balance(who)
}

#[test]
fn rules_out_of_range_are_refused() {
    let w = World::new();
    let p = Address::generate(&w.env);
    let bad = [
        Rules {
            cover_bps: 0,
            ..rules(&w, &p)
        },
        Rules {
            cover_bps: 10_001,
            ..rules(&w, &p)
        },
        Rules {
            min_rate_bps: 400,
            ..rules(&w, &p)
        },
        Rules {
            max_rate_bps: 200,
            ..rules(&w, &p)
        },
        Rules {
            max_rate_bps: 10_001,
            ..rules(&w, &p)
        },
        Rules {
            max_reserve_bps: 0,
            ..rules(&w, &p)
        },
        Rules {
            max_term_days: 0,
            ..rules(&w, &p)
        },
    ];
    for r in bad {
        let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            w.env.register(CoverPool, (&r,))
        }));
        assert!(made.is_err(), "{r:?}");
    }
}

#[test]
fn a_new_buyer_pays_the_base_rate() {
    let s = setup();
    let key = financed(&s.w, 1, 60);
    let q = s.c.quote(&key);
    assert_eq!(q.covered, COVERED);
    assert_eq!(q.rate_bps, 300);
    assert_eq!(q.premium, COVERED * 300 / 10_000);
    assert_eq!(q.history.financed, 0);
}

#[test]
fn the_rate_follows_the_buyers_history_within_floor_and_ceiling() {
    let s = setup();
    let w = &s.w;
    // Six invoices paid by their due dates and seen paid by the passport.
    for n in 1..=6 {
        let key = financed(w, n, 30);
        w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
        s.p.observe(&key);
    }
    let key = financed(w, 7, 60);
    // 300 - 6 x 50 = 0, held at the floor of 100.
    assert_eq!(s.c.quote(&key).rate_bps, 100);
    // Four invoices seen overdue: 0 + 4 x 400 = 1,600, held at the ceiling.
    let late: Vec<_> = (8..=11).map(|n| financed(w, n, 1)).collect();
    later(w, 2);
    for key in &late {
        s.p.observe(key);
    }
    assert_eq!(s.c.quote(&key).rate_bps, 1_500);
}

#[test]
fn the_holder_buys_cover_and_the_pool_sets_the_cover_aside() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    let premium = s.c.quote(&key).premium;
    let before = usdc(w, &w.factor);
    let cover = s.c.buy(&w.factor, &key, &premium);
    assert_eq!(cover.state, State::Open);
    assert_eq!(cover.covered, COVERED);
    assert_eq!(usdc(w, &w.factor), before - premium);
    assert_eq!(s.c.total_assets(), POOL + premium);
    assert_eq!(s.c.reserved(), COVERED);
    assert_eq!(
        s.c.try_buy(&w.factor, &key, &premium),
        Err(Ok(Error::AlreadyCovered))
    );
}

#[test]
fn cover_is_sold_only_to_the_holder_of_an_open_invoice_not_yet_due() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    assert_eq!(
        s.c.try_buy(&w.other, &key, &POOL),
        Err(Ok(Error::NotHolder))
    );
    let premium = s.c.quote(&key).premium;
    assert_eq!(
        s.c.try_buy(&w.factor, &key, &(premium - 1)),
        Err(Ok(Error::PriceMoved))
    );
    let long = financed(w, 2, 121);
    assert_eq!(
        s.c.try_buy(&w.factor, &long, &POOL),
        Err(Ok(Error::TermTooLong))
    );
    let unfinanced = w.reg.register(
        &w.seller,
        &w.qr(&Qr {
            number: 3,
            ..Qr::default()
        }),
        &(NOW + 60 * DAY),
    );
    assert_eq!(
        s.c.try_buy(&w.seller, &unfinanced, &POOL),
        Err(Ok(Error::NotOpen))
    );
    let none = BytesN::from_array(&w.env, &[9; 32]);
    assert_eq!(
        s.c.try_buy(&w.factor, &none, &POOL),
        Err(Ok(Error::NotFound))
    );
    later(w, 60);
    assert_eq!(
        s.c.try_buy(&w.factor, &key, &POOL),
        Err(Ok(Error::AlreadyDue))
    );
}

#[test]
fn the_pool_sets_aside_at_most_its_share_of_the_money() {
    let s = setup();
    let w = &s.w;
    // 5,000 of 10,000 can be set aside: four covers of 1,080 fit, a fifth does not.
    for n in 1..=4 {
        let key = financed(w, n, 60);
        s.c.buy(&w.factor, &key, &POOL);
    }
    let fifth = financed(w, 5, 60);
    assert_eq!(
        s.c.try_buy(&w.factor, &fifth, &POOL),
        Err(Ok(Error::PoolFull))
    );
}

#[test]
fn an_unpaid_invoice_is_claimed_after_the_wait_and_the_pool_takes_it_over() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    let premium = s.c.quote(&key).premium;
    s.c.buy(&w.factor, &key, &premium);
    w.reg.pay(&w.buyer, &key, &(200 * UNIT), &w.usdc);
    later(w, 60 + 30);
    assert_eq!(s.c.try_claim(&w.factor, &key), Err(Ok(Error::TooEarly)));
    later(w, 1);
    assert_eq!(s.c.try_claim(&w.other, &key), Err(Ok(Error::NotHolder)));
    let before = usdc(w, &w.factor);
    let paid = s.c.claim(&w.factor, &key);
    // 90% of the 1,000 still owed.
    assert_eq!(paid, 900 * UNIT);
    assert_eq!(usdc(w, &w.factor), before + paid);
    assert_eq!(w.reg.record(&key).unwrap().owner, Some(s.c.address.clone()));
    assert_eq!(s.c.reserved(), 0);
    let cover = s.c.cover(&key).unwrap();
    assert_eq!((cover.state, cover.paid_out), (State::Claimed, paid));
    assert_eq!(s.c.try_claim(&w.factor, &key), Err(Ok(Error::NoCover)));
    // The buyer pays late: the money reaches the pool.
    let pool = s.c.total_assets();
    w.reg.pay(&w.buyer, &key, &(1_000 * UNIT), &w.usdc);
    assert_eq!(s.c.total_assets(), pool + 1_000 * UNIT);
    assert_eq!(s.c.total_assets(), POOL + premium - paid + 1_000 * UNIT);
}

#[test]
fn a_disputed_invoice_cannot_be_claimed_and_its_cover_ends() {
    let s = setup();
    let w = &s.w;
    w.reg
        .bind(&w.buyer, &Jurisdiction::India, &w.hash_id(BUYER_ID));
    let key = financed(w, 1, 60);
    s.c.buy(&w.factor, &key, &POOL);
    w.reg.dispute(&w.buyer, &key, &symbol_short!("quality"));
    later(w, 100);
    assert_eq!(s.c.try_claim(&w.factor, &key), Err(Ok(Error::NotOpen)));
    s.c.end(&key);
    assert_eq!(s.c.cover(&key).unwrap().state, State::Ended);
    assert_eq!(s.c.reserved(), 0);
}

#[test]
fn cover_ends_when_the_invoice_is_paid_or_sold() {
    let s = setup();
    let w = &s.w;
    let paid = financed(w, 1, 60);
    let sold = financed(w, 2, 60);
    s.c.buy(&w.factor, &paid, &POOL);
    s.c.buy(&w.factor, &sold, &POOL);
    assert_eq!(s.c.try_end(&paid), Err(Ok(Error::StillOpen)));
    w.reg.pay(&w.buyer, &paid, &OWED, &w.usdc);
    s.c.end(&paid);
    w.reg.transfer_pledge(&w.factor, &sold, &w.other);
    later(w, 100);
    assert_eq!(s.c.try_claim(&w.other, &sold), Err(Ok(Error::NotHolder)));
    assert_eq!(s.c.try_claim(&w.factor, &sold), Err(Ok(Error::NotHolder)));
    s.c.end(&sold);
    assert_eq!(s.c.reserved(), 0);
    assert_eq!(s.c.try_end(&sold), Err(Ok(Error::NoCover)));
    assert_eq!(w.reg.record(&paid).unwrap().status, Status::Paid);
}

#[test]
fn underwriters_earn_the_premiums_and_cannot_take_money_set_aside() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    let premium = s.c.quote(&key).premium;
    s.c.buy(&w.factor, &key, &premium);
    let shares = s.c.balance(&w.other);
    assert_eq!(
        s.c.try_redeem(&shares, &w.other, &w.other),
        Err(Ok(Error::NotEnoughFree))
    );
    let max = s.c.max_redeem(&w.other);
    let got = s.c.redeem(&max, &w.other, &w.other);
    assert!(POOL + premium - COVERED - got <= 1);
    // Once the invoice is paid, the rest, premium included, comes out.
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    s.c.end(&key);
    let rest = s.c.balance(&w.other);
    let all = got + s.c.redeem(&rest, &w.other, &w.other);
    assert!(POOL + premium - all <= 1);
}

#[test]
fn deposits_and_redemptions_refuse_bad_amounts() {
    let s = setup();
    let w = &s.w;
    assert_eq!(
        s.c.try_deposit(&w.other, &0, &w.other),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        s.c.try_redeem(&0, &w.other, &w.other),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        s.c.try_redeem(&(s.c.balance(&w.other) + 1), &w.other, &w.other),
        Err(Ok(Error::InsufficientBalance))
    );
}
