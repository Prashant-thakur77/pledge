//! People who try to take the depositors' money.
mod setup;
use pledge_vault::MAX_POSITIONS;
use setup::*;

/// A visitor who deposits as much as the pool holds, and leaves again.
fn visit(w: &World, v: &VaultClient, event: impl Fn()) -> i128 {
    let visitor = person(w, POOL);
    let shares = v.deposit(&visitor, &POOL, &visitor, &0);
    event();
    let out = shares.min(v.max_redeem(&visitor));
    v.redeem(&out, &visitor, &visitor, &0);
    assert_eq!(v.balance(&visitor), 0);
    w.balance(&visitor) - POOL
}

#[test]
fn arriving_just_before_a_payment_earns_nothing() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    let gain = visit(&w, &v, || {
        w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    });
    assert!((-1..=0).contains(&gain), "{gain}");
    // The whole discount went to the depositor who carried the risk.
    assert!(POOL + 300 * UNIT - leave(&v, &w.other) <= 2);
}

#[test]
fn arriving_just_before_a_dispute_ends_earns_nothing() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    bind_buyer(&w);
    w.reg.dispute(&w.buyer, &key, &symbol_short!("broken"));
    later(&w, 30);
    let gain = visit(&w, &v, || w.reg.lapse(&key));
    assert!(gain <= 0, "{gain}");
    assert!(worth(&v, &w.other) >= POOL - 1);
}

/// The buyer waits until the vault gives up, then joins for a moment while it
/// pays.
#[test]
fn a_late_buyer_cannot_take_its_payment_back_as_a_depositor() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    later(&w, 91);
    let before = w.balance(&w.buyer);
    v.settle(&key);
    v.deposit(&w.buyer, &(990_000 * UNIT), &w.buyer, &0);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    leave(&v, &w.buyer);
    v.settle(&key);
    let cost = before - w.balance(&w.buyer);
    assert!((cost - OWED).abs() <= 1, "{cost}");
    assert!(worth(&v, &w.other) >= POOL + 299 * UNIT);
}

/// People who arrive pay for the whole debt, so a seller could dilute them
/// with a debt of a million behind an advance of one.
#[test]
fn a_huge_invoice_with_a_tiny_advance_is_refused() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let huge = offered_as(&w, &v, &qr(1, "100000000.00"), 60, UNIT);
    assert_eq!(v.try_finance(&huge), Err(Ok(Error::AdvanceTooLow)));
    let half = offered(&w, &v, 2, OWED / 2);
    v.finance(&half);
    // The most a new depositor pays for what it may never see again.
    let victim = person(&w, POOL);
    v.deposit(&victim, &POOL, &victim, &0);
    assert!(worth(&v, &victim) > POOL * 9 / 10);
}

/// A seller's second account lends the vault money for one moment.
#[test]
fn a_passing_deposit_does_not_lift_the_seller_limit() {
    let w = World::new();
    let p = Policy {
        max_seller: 2_500 * UNIT,
        ..policy(&w)
    };
    let v = funded(&w, &p);
    let key = offered_as(&w, &v, &qr(1, "1050000.00"), 60, 10_000 * UNIT);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::SellerLimit)));
    v.deposit(&w.factor, &(30_000 * UNIT), &w.factor, &0);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::SellerLimit)));
}

/// Tiny invoices would otherwise keep the vault full for months.
#[test]
fn nobody_can_close_the_vault_with_crumbs() {
    let w = World::new();
    let p = Policy {
        max_seller_bps: 10_000,
        ..policy(&w)
    };
    let v = funded(&w, &p);
    let crumb = |n| offered_as(&w, &v, &qr(n, "1000.00"), 120, 6 * UNIT);
    let half = MAX_POSITIONS / 2;
    for n in 1..=half {
        v.finance(&crumb(n));
    }
    let next = crumb(100);
    assert_eq!(v.try_finance(&next), Err(Ok(Error::AdvanceTooSmall)));
    // One 64th of the vault is a fair size.
    for n in half + 1..=MAX_POSITIONS {
        v.finance(&offered_as(&w, &v, &qr(n, "20000.00"), 60, 157 * UNIT));
    }
    let next = offered(&w, &v, 101, 900 * UNIT);
    assert_eq!(v.try_finance(&next), Err(Ok(Error::Full)));
}

/// Waiting for the day a position is given up on.
#[test]
fn leaving_late_shares_the_loss() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    v.deposit(&w.buyer, &POOL, &w.buyer, &0);
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    later(&w, 60 + 27);
    // Three of the 30 days are left, so nine tenths of the loss have been
    // taken by everybody.
    let got = leave(&v, &w.other);
    assert!((POOL - got - 405 * UNIT).abs() <= 1, "{got}");
}

/// A debt paid after the last depositor left belongs to nobody. The next one
/// gets it.
#[test]
fn money_that_arrives_in_an_empty_vault_is_not_lost() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    later(&w, 91);
    v.settle(&key);
    v.redeem(&v.balance(&w.other), &w.other, &w.other, &0);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    v.settle(&key);
    let next = person(&w, POOL);
    v.deposit(&next, &POOL, &next, &0);
    assert!(leave(&v, &next) >= POOL + OWED - 1);
}

#[test]
fn entries_nobody_touched_for_months_still_count() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered_as(&w, &v, &qr(1, "100000.00"), 120, 900 * UNIT);
    v.finance(&key);
    w.env.ledger().with_mut(|l| {
        l.timestamp += 135 * DAY;
        l.sequence_number += 135 * 17_280;
    });
    assert_eq!(v.value_of(&key), 450 * UNIT);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    v.settle(&key);
    assert!(leave(&v, &w.other) >= POOL + 299 * UNIT);
}

/// Random calls by everybody. After each: arriving never costs less than
/// leaving pays, `max_redeem` is accepted, a seller's exposure is what is lent
/// and not repaid, and what is owed on written-off invoices adds up.
#[test]
fn random_calls_keep_the_vaults_sums() {
    for seed in 0..16u64 {
        let w = World::new();
        let v = funded(&w, &policy(&w));
        bind_buyer(&w);
        let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut rnd = |n: u64| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x % n
        };
        // Each invoice, its advance, and whether the seller is free of it.
        let (mut keys, mut worked): (Vec<(BytesN<32>, i128, bool)>, _) = (vec![], [0u32; 8]);
        for step in 0..160u32 {
            let who = [&w.factor, &w.other][rnd(2) as usize].clone();
            let i = (!keys.is_empty()).then(|| rnd(keys.len() as u64) as usize);
            let act = [0, 0, 1, 2, 2, 3, 4, 5, 6, 7][rnd(10) as usize];
            let ok = match (act, i) {
                (0, _) | (_, None) => {
                    let advance = (600 + rnd(361) as i128) * UNIT;
                    let q = qr(1000 * seed as u32 + step, "100000.00");
                    let key = offered_as(&w, &v, &q, 1 + rnd(90), advance);
                    let ok = v.try_finance(&key).is_ok();
                    if ok {
                        keys.push((key, advance, false));
                    }
                    ok
                }
                (1, Some(i)) => {
                    let amount = 1 + rnd(1_300 * UNIT as u64) as i128;
                    w.reg
                        .try_pay(&w.buyer, &keys[i].0, &amount, &w.usdc)
                        .is_ok()
                }
                (2, Some(i)) => {
                    let done = v.try_settle(&keys[i].0).is_ok();
                    // Free only once all the money came.
                    keys[i].2 |= done && w.reg.record(&keys[i].0).unwrap().status == Status::Paid;
                    done
                }
                (3, Some(i)) => {
                    let k = &keys[i].0;
                    match rnd(3) {
                        0 => w.reg.try_dispute(&w.buyer, k, &symbol_short!("x")).is_ok(),
                        1 => w.reg.try_resolve(k, &(rnd(2) == 0)).is_ok(),
                        _ => w.reg.try_lapse(k).is_ok(),
                    }
                }
                (4 | 5, _) => {
                    later(&w, rnd(25));
                    true
                }
                (6, _) => {
                    let amount = 1 + rnd(5_000 * UNIT as u64) as i128;
                    v.deposit(&who, &amount, &who, &0);
                    true
                }
                _ => {
                    let part = v.max_redeem(&who) * rnd(101) as i128 / 100;
                    let redeem = || v.try_redeem(&part, &who, &who, &0).expect("max_redeem");
                    part > 0 && redeem().is_ok()
                }
            };
            worked[act] += ok as u32;
            assert!(v.assets_if_all_paid() >= v.total_assets());
            assert!(v.convert_to_assets(&v.convert_to_shares(&POOL)) <= POOL);
            let lent: i128 = keys.iter().filter(|k| !k.2).map(|k| k.1).sum();
            assert_eq!(v.exposure(&w.seller), lent);
            let open = v.positions();
            let debts = |k: &BytesN<32>| match w.reg.record(k).unwrap() {
                r if matches!(r.status, Status::Paid | Status::Cancelled) => 0,
                r => r.owed - r.paid,
            };
            let held: i128 = open.iter().map(|p| debts(&p.key)).sum();
            let given_up: i128 = keys
                .iter()
                .filter_map(|k| v.written_off(&k.0))
                .map(|p| p.owed)
                .sum();
            let cash = w.balance(&v.address);
            assert_eq!(v.assets_if_all_paid(), cash + held + given_up);
        }
        println!("seed {seed}: calls that went through by kind {worked:?}");
    }
}
