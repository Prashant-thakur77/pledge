//! People who try to live off the pool.
mod setup;
use pledge_cover::MAX_OPEN;
use setup::*;
use soroban_sdk::token::TokenClient;

/// One person with two accounts, and no document, tax number or buyer.
#[test]
fn an_invented_debt_gets_no_cover() {
    let s = setup();
    let w = &s.w;
    let (alias, thief) = (s.person(0), s.person(200 * UNIT));
    let nobody = BytesN::from_array(&w.env, &[100; 32]);
    let key = w.self_dealt(&alias, &thief, 1, &nobody, 5_000, NOW + 60);
    assert_eq!(s.c.try_quote(&key), Err(Ok(Error::LevelTooLow)));
    assert_eq!(
        s.c.try_buy(&thief, &key, &i128::MAX),
        Err(Ok(Error::LevelTooLow))
    );
    assert_eq!(s.c.total_assets(), POOL);
}

/// A buyer, a seller and a financier who are one person behind real-looking
/// documents. Every claim stays on their account, so the pool stops.
#[test]
fn one_party_can_cost_the_pool_only_its_share() {
    for limit in [
        |r| Rules {
            max_party_bps: 1_000,
            ..r
        },
        |r| Rules {
            max_party: 1_000 * UNIT,
            ..r
        },
    ] {
        let s = setup_with(limit);
        let w = &s.w;
        let first = financed(w, 1, 60);
        let second = financed(w, 2, 60);
        s.c.buy(&w.factor, &first, &POOL);
        let refused = || s.c.try_buy(&w.factor, &second, &POOL);
        assert_eq!(refused(), Err(Ok(Error::PartyLimit)));
        later(w, 91);
        assert_eq!(s.c.claim(&w.factor, &first), COVERED);
        // A year later nothing has been forgotten.
        later(w, 400);
        let third = financed(w, 3, 60);
        assert_eq!(
            s.c.try_buy(&w.factor, &third, &POOL),
            Err(Ok(Error::PartyLimit))
        );
    }
}

/// The buyer joins the pool for a moment while it pays what it owes the pool.
#[test]
fn a_late_buyer_cannot_take_its_payment_back_as_an_underwriter() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    s.c.buy(&w.factor, &key, &POOL);
    later(w, 91);
    s.c.claim(&w.factor, &key);
    let before = w.balance(&w.buyer);
    s.c.deposit(&w.buyer, &(990_000 * UNIT), &w.buyer, &0);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    s.leave(&w.buyer);
    s.c.end(&key);
    let cost = before - w.balance(&w.buyer);
    assert!((cost - OWED).abs() <= 1, "{cost}");
    assert!(s.worth(&w.other) > POOL);
}

/// The same for somebody who only sees the payment coming.
#[test]
fn a_visitor_gets_nothing_out_of_a_late_payment() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    s.c.buy(&w.factor, &key, &POOL);
    later(w, 91);
    s.c.claim(&w.factor, &key);
    let visitor = s.person(POOL);
    s.c.deposit(&visitor, &POOL, &visitor, &0);
    // Part of the debt first, then the rest.
    w.reg.pay(&w.buyer, &key, &(OWED / 3), &w.usdc);
    s.c.end(&key);
    assert_eq!(s.c.cover(&key).unwrap().owing, OWED - OWED / 3);
    assert_eq!(s.c.try_end(&key), Err(Ok(Error::StillOpen)));
    w.reg.pay(&w.buyer, &key, &(OWED - OWED / 3), &w.usdc);
    s.c.end(&key);
    assert_eq!(s.c.assets_if_all_paid(), s.c.total_assets());
    assert!(s.leave(&visitor) <= POOL);
}

/// A debt nobody will pay stops weighing on people who arrive.
#[test]
fn a_debt_is_forgotten_for_arrivals_after_a_year_but_never_for_the_party() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    s.c.buy(&w.factor, &key, &POOL);
    later(w, 91);
    let paid = s.c.claim(&w.factor, &key);
    assert_eq!(s.c.assets_if_all_paid(), s.c.total_assets() + OWED);
    later(w, 60 + 365 - 91);
    assert_eq!(s.c.try_end(&key), Err(Ok(Error::StillOpen)));
    later(w, 1);
    s.c.end(&key);
    assert_eq!(s.c.assets_if_all_paid(), s.c.total_assets());
    assert_eq!(s.c.cover(&key).unwrap().state, State::Claimed);
    assert_eq!(s.c.exposure(&Subject::Seller(w.seller.clone())), paid);
    // It can still be paid.
    let before = s.c.total_assets();
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    s.c.end(&key);
    assert_eq!(s.c.total_assets(), before + OWED);
    assert_eq!(s.c.cover(&key).unwrap().state, State::Recovered);
}

/// A thief lends the pool money for one moment to lift its limits.
#[test]
fn a_passing_deposit_lifts_no_limit() {
    let big = Qr {
        total: "1200000.00".into(),
        ..Qr::default()
    };
    let s = setup_with(|r| Rules {
        max_party: POOL / 10,
        ..r
    });
    let w = &s.w;
    let key = sold(w, &w.seller, &big, 60, 11_100 * UNIT);
    s.c.deposit(&w.factor, &(90_000 * UNIT), &w.factor, &0);
    assert_eq!(
        s.c.try_buy(&w.factor, &key, &POOL),
        Err(Ok(Error::PartyLimit))
    );
    // Without the limit in money, the deposit has to stay.
    let s = setup();
    let w = &s.w;
    let key = sold(w, &w.seller, &big, 60, 11_100 * UNIT);
    assert_eq!(
        s.c.try_buy(&w.factor, &key, &POOL),
        Err(Ok(Error::PoolFull))
    );
    s.c.deposit(&w.factor, &(90_000 * UNIT), &w.factor, &0);
    let all = s.c.balance(&w.factor);
    let limit = 9_990 * UNIT;
    assert_eq!(
        s.c.try_buy(&w.factor, &key, &POOL)
            .unwrap()
            .unwrap()
            .covered,
        limit
    );
    s.c.redeem(&s.c.max_redeem(&w.factor), &w.factor, &w.factor, &0);
    assert!(s.c.balance(&w.factor) > all / 10);
    assert!(s.c.total_assets() >= 2 * limit);
}

/// A holder who already knows that the buyer does not pay.
#[test]
fn a_known_defaulter_gets_no_cover_on_the_last_day() {
    let s = setup();
    let w = &s.w;
    let old = financed(w, 1, 1);
    s.p.observe(&old);
    let doomed = financed(w, 2, 40);
    // The passport has not heard that the first is overdue, but the last week
    // before a due date is closed to everybody.
    later(w, 33);
    assert_eq!(
        s.c.try_buy(&w.factor, &doomed, &POOL),
        Err(Ok(Error::AlreadyDue))
    );
    let next = financed(w, 3, 40);
    s.p.observe(&old);
    assert_eq!(
        s.c.try_buy(&w.factor, &next, &POOL),
        Err(Ok(Error::BuyerLate))
    );
    w.reg.pay(&w.buyer, &old, &OWED, &w.usdc);
    s.p.observe(&old);
    assert_eq!(s.c.buy(&w.factor, &next, &POOL).rate_bps, 700);
}

/// Buying cover puts the invoice in the passport, so a missed due date counts.
#[test]
fn cover_makes_the_passport_watch_the_invoice() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    s.c.buy(&w.factor, &key, &POOL);
    assert!(s.p.seen(&key).is_some());
    later(w, 61);
    assert!(s.p.observe(&key).overdue);
}

#[test]
fn nobody_can_close_the_pool_with_crumbs() {
    let s = setup_with(|r| Rules {
        max_reserve_bps: 10_000,
        ..r
    });
    let w = &s.w;
    let invoice = |n, total: &str, advance| {
        let qr = Qr {
            number: n,
            total: total.into(),
            ..Qr::default()
        };
        sold(w, &w.seller, &qr, 60, advance)
    };
    let half = MAX_OPEN / 2;
    for n in 1..=half {
        s.c.buy(&w.factor, &invoice(n, "1000.00", 8 * UNIT), &POOL);
    }
    assert_eq!(
        s.c.try_buy(&w.factor, &invoice(100, "1000.00", 8 * UNIT), &POOL),
        Err(Ok(Error::TooSmall))
    );
    // One 64th of what the pool may set aside is a fair size.
    for n in half + 1..=MAX_OPEN {
        s.c.buy(&w.factor, &invoice(n, "20000.00", 180 * UNIT), &POOL);
    }
    assert_eq!(
        s.c.try_buy(&w.factor, &financed(w, 101, 60), &POOL),
        Err(Ok(Error::Full))
    );
}

/// An export sale to a foreign buyer, whom nobody can look up.
fn export(w: &World, seller: &Address, id: &'static str, n: u32) -> BytesN<32> {
    let qr = Qr {
        seller: id,
        buyer: "URP",
        number: n,
        ..Qr::default()
    };
    sold(w, seller, &qr, 60, ADVANCE)
}

/// Two exporters with foreign buyers who have nothing to do with each other.
#[test]
fn an_unpaid_export_invoice_does_not_close_the_pool_to_other_exporters() {
    let s = setup_with(|r| Rules {
        max_party: 1_000 * UNIT,
        ..r
    });
    let w = &s.w;
    let second = s.person(0);
    w.reg
        .bind(&second, &Jurisdiction::India, &w.hash_id(SECOND_ID));
    let a = export(w, &w.seller, SELLER_ID, 1);
    // Nobody can look the buyer up, so it costs the ceiling.
    assert_eq!(s.c.buy(&w.factor, &a, &POOL).rate_bps, 1_500);
    later(w, 91);
    s.c.claim(&w.factor, &a);
    let b = export(w, &second, SECOND_ID, 2);
    s.c.buy(&w.factor, &b, &POOL);
    // The seller's own limit still holds.
    let c = export(w, &w.seller, SELLER_ID, 3);
    assert_eq!(
        s.c.try_buy(&w.factor, &c, &POOL),
        Err(Ok(Error::PartyLimit))
    );
}

/// Sellers who hide their buyers, or name foreign ones, leave no history
/// behind and no buyer who can dispute. Together they can cost the pool only
/// one fixed share of its money.
#[test]
fn buyers_nobody_can_look_up_share_one_limit() {
    let s = setup_with(|r| Rules {
        max_party: 750 * UNIT,
        ..r
    });
    let w = &s.w;
    let nobody = Subject::Buyer(BytesN::from_array(&w.env, &[0; 32]));
    let sellers = [SECOND_ID, "29DDDDD0000D1ZS", "29EEEEE0000E1ZR"].map(|id| {
        let who = s.person(0);
        w.reg.bind(&who, &Jurisdiction::India, &w.hash_id(id));
        (who, id)
    });
    let first = export(w, &w.seller, SELLER_ID, 1);
    assert_eq!(
        s.c.buy(&w.factor, &first, &POOL).buyer_ref,
        BytesN::from_array(&w.env, &[0; 32])
    );
    let second = export(w, &sellers[0].0, sellers[0].1, 2);
    s.c.buy(&w.factor, &second, &POOL);
    assert_eq!(s.c.exposure(&nobody), 2 * COVERED);
    let third = export(w, &sellers[1].0, sellers[1].1, 3);
    let buy = || s.c.try_buy(&w.factor, &third, &POOL);
    assert_eq!(buy(), Err(Ok(Error::PartyLimit)));
    // A buyer with a name is not held back by them.
    let named = Qr {
        seller: sellers[2].1,
        number: 4,
        ..Qr::default()
    };
    let named = sold(w, &sellers[2].0, &named, 60, ADVANCE);
    s.c.buy(&w.factor, &named, &POOL);
    // A paid invoice makes room again.
    w.reg.pay(&w.buyer, &first, &OWED, &w.usdc);
    s.c.end(&first);
    assert_eq!(s.c.exposure(&nobody), COVERED);
    assert!(buy().is_ok());
}

/// The debt counts once a claim is paid, so a tiny advance on a huge invoice
/// would keep underwriters away.
#[test]
fn a_huge_invoice_with_a_tiny_advance_is_refused() {
    let s = setup();
    let w = &s.w;
    let qr = |n| Qr {
        number: n,
        ..Qr::default()
    };
    let tiny = sold(w, &w.seller, &qr(1), 60, OWED / 2 - 1);
    assert_eq!(s.c.try_quote(&tiny), Err(Ok(Error::AdvanceTooLow)));
    let half = sold(w, &w.seller, &qr(2), 60, OWED / 2);
    assert_eq!(s.c.quote(&half).covered, OWED / 2 * 9 / 10);
}

/// Arrive just before a premium, leave just after.
#[test]
fn a_visitor_cannot_skim_a_premium() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    let visitor = s.person(2 * POOL);
    s.c.deposit(&visitor, &POOL, &visitor, &0);
    s.c.buy(&w.factor, &key, &POOL);
    s.leave(&visitor);
    assert!(w.balance(&visitor) <= 2 * POOL);
    // The same for one who arrives while the cover is open and leaves when it ends.
    let before = w.balance(&visitor);
    s.c.deposit(&visitor, &POOL, &visitor, &0);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    s.c.end(&key);
    s.leave(&visitor);
    assert!(w.balance(&visitor) <= before);
}

/// An underwriter who sees an unpaid invoice coming cannot leave the loss to
/// the others.
#[test]
fn leaving_before_a_claim_does_not_avoid_it() {
    // A week before the due date, on it to the second, and a day after.
    for days in [53, 60, 61] {
        let s = setup();
        let w = &s.w;
        s.c.deposit(&w.buyer, &POOL, &w.buyer, &0);
        let key = financed(w, 1, 60);
        let premium = s.c.buy(&w.factor, &key, &POOL).premium;
        later(w, days);
        let got = s.leave(&w.other);
        let loss = POOL - got;
        // Half of the pool, so half of the claim, less half of the premium.
        assert!((loss - (COVERED - premium) / 2).abs() <= 1, "{loss}");
        later(w, 91 - days);
        s.c.claim(&w.factor, &key);
        assert!((s.leave(&w.buyer) - got).abs() <= 2);
    }
}

/// An invoice paid on time is no loss, whether or not anyone has said so.
#[test]
fn a_paid_invoice_costs_a_leaving_underwriter_nothing() {
    let s = setup();
    let w = &s.w;
    s.c.deposit(&w.buyer, &POOL, &w.buyer, &0);
    let key = financed(w, 1, 60);
    let premium = s.c.buy(&w.factor, &key, &POOL).premium;
    later(w, 50);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    later(w, 11);
    let got = s.leave(&w.other);
    assert!((got - POOL - premium / 2).abs() <= 1, "{got}");
    s.c.end(&key);
    assert!((s.leave(&w.buyer) - got).abs() <= 2);
}

/// A debt paid after the last underwriter left belongs to nobody. The next one
/// gets it.
#[test]
fn money_that_arrives_in_an_empty_pool_is_not_lost() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 60);
    s.c.buy(&w.factor, &key, &POOL);
    later(w, 91);
    s.c.claim(&w.factor, &key);
    s.leave(&w.other);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    s.c.end(&key);
    let next = s.person(POOL);
    s.c.deposit(&next, &POOL, &next, &0);
    assert!(s.leave(&next) >= POOL + OWED - 1);
}

#[test]
fn a_donation_to_an_empty_pool_costs_the_donor() {
    let s = setup();
    let w = &s.w;
    s.leave(&w.other);
    let start = w.balance(&w.factor);
    let one = s.c.deposit(&w.factor, &1, &w.factor, &0);
    TokenClient::new(&w.env, &w.usdc).transfer(&w.factor, &s.c.address, &POOL);
    s.c.deposit(&w.other, &POOL, &w.other, &0);
    let got = s.leave(&w.other);
    s.c.redeem(&one, &w.factor, &w.factor, &0);
    let donor = start - w.balance(&w.factor);
    assert!(donor > 100 * (POOL - got));
}

#[test]
fn entries_nobody_touched_for_months_still_count() {
    let s = setup();
    let w = &s.w;
    let key = financed(w, 1, 120);
    s.c.buy(&w.factor, &key, &POOL);
    w.env.ledger().with_mut(|l| {
        l.timestamp += 151 * DAY;
        l.sequence_number += 151 * 17_280;
    });
    assert_eq!(s.c.exposure(&Subject::Seller(w.seller.clone())), COVERED);
    assert_eq!(s.c.reserved(), COVERED);
    assert_eq!(s.c.claim(&w.factor, &key), COVERED);
}

/// Random calls by everybody. After each: money covers every promise, no
/// redemption breaks the reserve, an exposure is exactly the open and unpaid
/// covers, the debts add up, and arriving never costs less than leaving pays.
#[test]
fn random_calls_keep_the_pools_sums() {
    for seed in 0..24u64 {
        let s = setup();
        let w = &s.w;
        w.reg
            .bind(&w.buyer, &Jurisdiction::India, &w.hash_id(BUYER_ID));
        let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut rnd = |n: u64| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x % n
        };
        let mut keys: Vec<BytesN<32>> = vec![];
        let mut worked = [0u32; 11];
        for step in 0..200u32 {
            let who = [&w.factor, &w.other][rnd(2) as usize];
            let key = (!keys.is_empty()).then(|| keys[rnd(keys.len() as u64) as usize].clone());
            let act = [0, 0, 1, 1, 2, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10][rnd(15) as usize];
            let owner = key.as_ref().and_then(|k| w.reg.owner_of(k));
            let who = match owner {
                Some(o) if act < 7 && rnd(4) > 0 => o,
                _ => who.clone(),
            };
            let who = &who;
            let ok = match (act, key) {
                (0, _) | (1, None) => {
                    keys.push(financed(w, 1000 * seed as u32 + step, 1 + rnd(90)));
                    true
                }
                (1 | 2, Some(k)) => s.c.try_buy(who, &k, &POOL).is_ok(),
                (3, Some(k)) => s.c.try_claim(who, &k).is_ok(),
                (4, Some(k)) => s.c.try_end(&k).is_ok(),
                (5, Some(k)) => {
                    let amount = 1 + rnd(1_300 * UNIT as u64) as i128;
                    w.reg.try_pay(&w.buyer, &k, &amount, &w.usdc).is_ok()
                }
                (6, Some(k)) => {
                    let to = [&w.factor, &w.other][rnd(2) as usize];
                    w.reg.try_transfer_pledge(who, &k, to).is_ok()
                }
                (7, Some(k)) => match rnd(4) {
                    0 => w.reg.try_dispute(&w.buyer, &k, &symbol_short!("x")).is_ok(),
                    1 => w.reg.try_resolve(&k, &(rnd(2) == 0)).is_ok(),
                    2 => w.reg.try_lapse(&k).is_ok(),
                    _ => w.reg.try_release(who, &k).is_ok(),
                },
                (8, _) => {
                    later(w, rnd(25));
                    true
                }
                (9, _) => {
                    let amount = 1 + rnd(5_000 * UNIT as u64) as i128;
                    s.c.deposit(who, &amount, who, &0);
                    true
                }
                _ => {
                    let part = s.c.max_redeem(who) * rnd(101) as i128 / 100;
                    part > 0 && {
                        let ok = s.c.try_redeem(&part, who, who, &0).expect("max_redeem");
                        assert!(s.c.total_assets() >= 2 * s.c.reserved());
                        ok.is_ok()
                    }
                }
            };
            worked[act] += ok as u32;
            let (cash, reserved) = (s.c.total_assets(), s.c.reserved());
            assert!(cash >= reserved && s.c.earned_assets() <= cash);
            assert!(s.c.convert_to_assets(&s.c.convert_to_shares(&POOL)) <= POOL);
            let covers: Vec<_> = keys.iter().filter_map(|k| s.c.cover(k)).collect();
            let sum = |state: State, of: fn(&pledge_cover::Cover) -> i128| -> i128 {
                covers.iter().filter(|c| c.state == state).map(of).sum()
            };
            let unpaid = sum(State::Claimed, |c| c.paid_out);
            assert_eq!(reserved, sum(State::Open, |c| c.covered));
            assert_eq!(
                s.c.assets_if_all_paid() - cash,
                sum(State::Claimed, |c| c.owing)
            );
            for party in [
                Subject::Seller(w.seller.clone()),
                Subject::Buyer(w.hash_id(BUYER_ID)),
            ] {
                assert_eq!(s.c.exposure(&party), reserved + unpaid);
            }
        }
        println!("seed {seed}: calls that went through by kind {worked:?}");
    }
}
