//! The cover pool against the real register and passport.
mod setup;
use pledge_cover::CoverPool;
use pledge_registry::Status;
use setup::*;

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
        Rules {
            max_party_bps: 0,
            ..rules(&w, &p)
        },
        Rules {
            max_party: 0,
            ..rules(&w, &p)
        },
        Rules {
            unnamed_parties: 0,
            ..rules(&w, &p)
        },
        Rules {
            min_advance_bps: 0,
            ..rules(&w, &p)
        },
        Rules {
            min_cover: 0,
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
    // Four invoices paid late: 0 + 4 x 400 = 1,600, held at the ceiling.
    let late: Vec<_> = (8..=11).map(|n| financed(w, n, 1)).collect();
    for key in &late {
        s.p.observe(key);
    }
    later(w, 2);
    for key in &late {
        assert!(s.p.observe(key).overdue);
    }
    // While one is still unpaid, nothing is sold.
    assert_eq!(s.c.try_quote(&key), Err(Ok(Error::BuyerLate)));
    assert_eq!(
        s.c.try_buy(&w.factor, &key, &POOL),
        Err(Ok(Error::BuyerLate))
    );
    for key in &late {
        w.reg.pay(&w.buyer, key, &OWED, &w.usdc);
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
    let before = w.balance(&w.factor);
    let cover = s.c.buy(&w.factor, &key, &premium);
    assert_eq!(cover.state, State::Open);
    assert_eq!(cover.covered, COVERED);
    assert_eq!(w.balance(&w.factor), before - premium);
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
    // Selling stops seven days before the due date.
    later(w, 53);
    assert_eq!(
        s.c.try_buy(&w.factor, &key, &POOL),
        Err(Ok(Error::AlreadyDue))
    );
}

#[test]
fn the_pool_sets_aside_at_most_its_share_of_the_money() {
    let s = setup();
    let w = &s.w;
    // Half of the money can be set aside: seven covers of 720 fit, an eighth does not.
    for n in 1..=7 {
        let key = financed(w, n, 60);
        s.c.buy(&w.factor, &key, &POOL);
    }
    let eighth = financed(w, 8, 60);
    assert_eq!(
        s.c.try_buy(&w.factor, &eighth, &POOL),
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
    let before = w.balance(&w.factor);
    let paid = s.c.claim(&w.factor, &key);
    // 90% of the 600 that has not come back.
    assert_eq!(paid, 540 * UNIT);
    assert_eq!(w.balance(&w.factor), before + paid);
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
    // Until someone records that, the claim still counts against the buyer.
    let buyer = Subject::Buyer(cover.buyer_ref.clone());
    assert_eq!(s.c.exposure(&buyer), paid);
    s.c.end(&key);
    assert_eq!(s.c.cover(&key).unwrap().state, State::Recovered);
    assert_eq!(s.c.exposure(&buyer), 0);
    assert_eq!(s.c.exposure(&Subject::Seller(w.seller.clone())), 0);
    assert_eq!(s.c.try_end(&key), Err(Ok(Error::NoCover)));
}

#[test]
fn cover_survives_a_dispute_that_the_buyer_loses() {
    let s = setup();
    let w = &s.w;
    w.reg
        .bind(&w.buyer, &Jurisdiction::India, &w.hash_id(BUYER_ID));
    let key = financed(w, 1, 60);
    s.c.buy(&w.factor, &key, &POOL);
    w.reg.dispute(&w.buyer, &key, &symbol_short!("quality"));
    later(w, 100);
    // Nothing is paid during a dispute, and nobody can end the cover either.
    assert_eq!(s.c.try_claim(&w.factor, &key), Err(Ok(Error::NotOpen)));
    assert_eq!(s.c.try_end(&key), Err(Ok(Error::StillOpen)));
    w.reg.resolve(&key, &false);
    assert_eq!(s.c.claim(&w.factor, &key), COVERED);
}

#[test]
fn cover_ends_when_the_buyer_wins_a_dispute() {
    let s = setup();
    let w = &s.w;
    w.reg
        .bind(&w.buyer, &Jurisdiction::India, &w.hash_id(BUYER_ID));
    let key = financed(w, 1, 60);
    s.c.buy(&w.factor, &key, &POOL);
    w.reg.dispute(&w.buyer, &key, &symbol_short!("quality"));
    w.reg.resolve(&key, &true);
    later(w, 100);
    assert_eq!(s.c.try_claim(&w.factor, &key), Err(Ok(Error::NotOpen)));
    s.c.end(&key);
    assert_eq!(s.c.cover(&key).unwrap().state, State::Ended);
    assert_eq!(s.c.reserved(), 0);
}

#[test]
fn cover_nobody_claims_ends_after_the_window() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    s.c.buy(&w.factor, &key, &POOL);
    later(w, 60 + 30 + 60);
    assert_eq!(s.c.try_end(&key), Err(Ok(Error::StillOpen)));
    later(w, 1);
    s.c.end(&key);
    assert_eq!(s.c.reserved(), 0);
    assert_eq!(s.c.try_claim(&w.factor, &key), Err(Ok(Error::NoCover)));
}

#[test]
fn the_next_holder_can_buy_cover_once_the_old_one_ended() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    s.c.buy(&w.factor, &key, &POOL);
    w.reg.transfer_pledge(&w.factor, &key, &w.other);
    assert_eq!(
        s.c.try_buy(&w.other, &key, &POOL),
        Err(Ok(Error::AlreadyCovered))
    );
    s.c.end(&key);
    let cover = s.c.buy(&w.other, &key, &POOL);
    assert_eq!((cover.holder, cover.state), (w.other.clone(), State::Open));
    later(w, 91);
    assert_eq!(s.c.claim(&w.other, &key), COVERED);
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
        s.c.try_redeem(&shares, &w.other, &w.other, &0),
        Err(Ok(Error::NotEnoughFree))
    );
    // Half of the money may be set aside, so twice the cover has to stay.
    let max = s.c.max_redeem(&w.other);
    let got = s.c.redeem(&max, &w.other, &w.other, &0);
    assert!(POOL + premium - 2 * COVERED - got <= 1);
    // Once the invoice is paid, the rest, premium included, comes out.
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    s.c.end(&key);
    let all = got + s.leave(&w.other);
    assert!(POOL + premium - all <= 1);
}

#[test]
fn deposits_and_redemptions_refuse_bad_amounts_and_prices() {
    let s = setup();
    let w = &s.w;
    assert_eq!(
        s.c.try_deposit(&w.other, &0, &w.other, &0),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        s.c.try_redeem(&0, &w.other, &w.other, &0),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        s.c.try_redeem(&(s.c.balance(&w.other) + 1), &w.other, &w.other, &0),
        Err(Ok(Error::InsufficientBalance))
    );
    let shares = s.c.preview_deposit(&POOL);
    assert_eq!(
        s.c.try_deposit(&w.other, &POOL, &w.other, &(shares + 1)),
        Err(Ok(Error::PriceMoved))
    );
    assert_eq!(s.c.deposit(&w.other, &POOL, &w.other, &shares), shares);
    let assets = s.c.preview_redeem(&shares);
    assert_eq!(
        s.c.try_redeem(&shares, &w.other, &w.other, &(assets + 1)),
        Err(Ok(Error::PriceMoved))
    );
    assert_eq!(s.c.redeem(&shares, &w.other, &w.other, &assets), assets);
}

#[test]
fn cover_follows_the_advance_and_not_the_amount_written_down() {
    let s = setup();
    let w = &s.w;
    // Half of the advance came back, so half of it is left to cover.
    let part = financed(w, 1, 60);
    w.reg.pay(&w.buyer, &part, &(ADVANCE / 2), &w.usdc);
    assert_eq!(s.c.quote(&part).covered, COVERED / 2);
    // All of it did. The rest of the invoice is profit, which is not covered.
    w.reg.pay(&w.buyer, &part, &(ADVANCE / 2), &w.usdc);
    assert_eq!(s.c.try_quote(&part), Err(Ok(Error::NothingLost)));
}

#[test]
fn a_pool_can_refuse_test_keys_and_crumbs() {
    let s = setup_with(|r| Rules {
        allow_test_keys: false,
        ..r
    });
    let key = financed(&s.w, 1, 60);
    assert_eq!(s.c.try_quote(&key), Err(Ok(Error::TestKey)));
    let s = setup_with(|r| Rules {
        min_cover: COVERED + 1,
        ..r
    });
    let key = financed(&s.w, 1, 60);
    assert_eq!(
        s.c.try_buy(&s.w.factor, &key, &POOL),
        Err(Ok(Error::TooSmall))
    );
}

#[test]
fn a_dispute_does_not_raise_the_buyers_rate() {
    let s = setup();
    let w = &s.w;
    w.reg
        .bind(&w.buyer, &Jurisdiction::India, &w.hash_id(BUYER_ID));
    let disputed = financed(w, 1, 60);
    w.reg
        .dispute(&w.buyer, &disputed, &symbol_short!("quality"));
    s.p.observe(&disputed);
    let key = financed(w, 2, 60);
    let q = s.c.quote(&key);
    assert_eq!((q.history.disputed, q.rate_bps), (1, 300));
}
