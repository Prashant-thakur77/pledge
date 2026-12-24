//! The vault against the real register.
mod setup;
use pledge_registry::{Change, GovKey};
use setup::*;
use soroban_sdk::{token::TokenClient, MuxedAddress};

// --- Policy ---

#[test]
fn the_policy_is_fixed_and_readable() {
    let w = World::new();
    let v = vault_with(&w, &policy(&w));
    assert_eq!(v.policy(), policy(&w));
    assert_eq!(v.asset(), w.usdc);
    assert_eq!(v.decimals(), 10);
    assert_eq!(v.total_assets(), 0);
}

#[test]
fn a_policy_out_of_range_is_refused() {
    let w = World::new();
    let base = policy(&w);
    let bad = [
        Policy {
            max_seller: 0,
            ..base.clone()
        },
        Policy {
            min_advance_bps: 0,
            ..base.clone()
        },
        Policy {
            min_advance_bps: 8_001,
            ..base.clone()
        },
        Policy {
            max_advance_bps: 0,
            ..base.clone()
        },
        Policy {
            max_advance_bps: 10_001,
            ..base.clone()
        },
        Policy {
            max_seller_bps: 0,
            ..base.clone()
        },
        Policy {
            max_term_days: 0,
            ..base.clone()
        },
        Policy {
            min_advance: 0,
            ..base.clone()
        },
    ];
    for p in bad {
        let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            w.env.register(Vault, (&p,))
        }));
        assert!(made.is_err(), "{p:?}");
    }
}

// --- Deposits and redemptions ---

#[test]
fn deposits_and_redemptions_move_shares_and_money() {
    let w = World::new();
    let v = vault_with(&w, &policy(&w));
    let shares = v.deposit(&w.other, &POOL, &w.other, &0);
    assert_eq!(shares, POOL * 1_000);
    assert_eq!(v.balance(&w.other), shares);
    assert_eq!(v.total_assets(), POOL);
    assert_eq!(v.convert_to_assets(&shares), POOL);
    assert_eq!(v.max_redeem(&w.other), shares);

    let receiver = Address::generate(&w.env);
    assert_eq!(v.preview_redeem(&(shares / 4)), POOL / 4);
    assert_eq!(v.redeem(&(shares / 4), &receiver, &w.other, &0), POOL / 4);
    assert_eq!(w.balance(&receiver), POOL / 4);
    assert_eq!(v.total_assets(), POOL * 3 / 4);
}

#[test]
fn deposit_and_redeem_refuse_bad_amounts() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    assert_eq!(
        v.try_deposit(&w.other, &0, &w.other, &0),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        v.try_redeem(&0, &w.other, &w.other, &0),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        v.try_redeem(&1, &w.factor, &w.factor, &0),
        Err(Ok(Error::InsufficientBalance))
    );
}

#[test]
fn shares_are_a_standard_token() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let friend = Address::generate(&w.env);
    v.transfer(&w.other, MuxedAddress::from(friend.clone()), &1_000);
    assert_eq!(v.balance(&friend), 1_000);
    let until = w.env.ledger().sequence() + 10;
    v.approve(&friend, &w.other, &500, &until);
    v.transfer_from(&w.other, &friend, &w.other, &500);
    assert_eq!(v.balance(&friend), 500);
    assert_eq!(v.allowance(&friend, &w.other), 0);
    assert_eq!(
        v.redeem(&500, &friend, &friend, &0),
        0,
        "500 share units < 1 unit"
    );
}

#[test]
fn redemptions_are_limited_to_money_on_hand() {
    let w = World::new();
    let p = Policy {
        max_seller_bps: 10_000,
        ..policy(&w)
    };
    let v = funded(&w, &p);
    for n in 1..=10 {
        let key = offered(&w, &v, n, 900 * UNIT);
        v.finance(&key);
    }
    let cash = POOL - 9_000 * UNIT;
    assert_eq!(w.balance(&v.address), cash);
    assert_eq!(v.total_assets(), POOL);
    let all = v.balance(&w.other);
    assert_eq!(
        v.try_redeem(&all, &w.other, &w.other, &0),
        Err(Ok(Error::NotEnoughCash))
    );
    let max = v.max_redeem(&w.other);
    assert!(max < all);
    let got = v.redeem(&max, &w.other, &w.other, &0);
    assert!(got <= cash && cash - got <= 1, "{got} of {cash}");
}

#[test]
fn the_first_depositor_cannot_steal_from_the_next() {
    let w = World::new();
    let v = vault_with(&w, &policy(&w));
    let (attacker, victim) = (Address::generate(&w.env), Address::generate(&w.env));
    let mint = StellarAssetClient::new(&w.env, &w.usdc);
    mint.mint(&attacker, &(POOL + 1));
    mint.mint(&victim, &POOL);

    // One unit for shares, then a large donation to push the share price up.
    v.deposit(&attacker, &1, &attacker, &0);
    TokenClient::new(&w.env, &w.usdc).transfer(&attacker, &v.address, &POOL);
    let shares = v.deposit(&victim, &POOL, &victim, &0);
    assert!(shares > 0);

    let got = v.redeem(&shares, &victim, &victim, &0);
    let attacker_shares = v.balance(&attacker);
    let back = v.redeem(&attacker_shares, &attacker, &attacker, &0);
    // The victim loses under 0.1%; the attacker loses about half the donation.
    assert!(POOL - got < POOL / 1_000, "victim lost {}", POOL - got);
    assert!(back < (POOL + 1) * 6 / 10, "attacker got back {back}");
    assert!(POOL + 1 - back > POOL - got);
}

#[test]
fn a_deposit_too_small_for_one_share_unit_is_refused() {
    let w = World::new();
    let v = vault_with(&w, &policy(&w));
    let attacker = person(&w, POOL * 10 + 1);
    v.deposit(&attacker, &1, &attacker, &0);
    TokenClient::new(&w.env, &w.usdc).transfer(&attacker, &v.address, &(POOL * 10));
    assert_eq!(
        v.try_deposit(&w.other, &1, &w.other, &0),
        Err(Ok(Error::ZeroShares))
    );
    assert_eq!(w.balance(&w.other), 1_000_000 * UNIT);
}

// --- Financing ---

#[test]
fn anyone_can_finance_an_invoice_offered_to_the_vault() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    // No signatures at all.
    w.env.set_auths(&[]);
    assert_eq!(v.finance(&key), 900 * UNIT);
    assert_eq!(w.balance(&w.seller), 900 * UNIT);
    assert_eq!(w.reg.owner_of(&key), Some(v.address.clone()));
    let r = w.reg.record(&key).unwrap();
    assert_eq!(r.status, Status::Pledged);
    assert_eq!(r.owed, OWED);
    assert_eq!(v.positions().len(), 1);
    assert_eq!(v.exposure(&w.seller), 900 * UNIT);
    // Cash went down by the advance and the position replaced it.
    assert_eq!(v.total_assets(), POOL);
    assert_eq!(v.value_of(&key), 900 * UNIT);
}

#[test]
fn repayments_reach_the_vault_and_raise_the_share_price() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 960 * UNIT);
    v.finance(&key);
    w.reg.pay(&w.buyer, &key, &(200 * UNIT), &w.usdc);
    // 1,000 still owed is more than the 960 advanced, so the position keeps
    // its value and the 200 is profit.
    assert_eq!(v.value_of(&key), 960 * UNIT);
    assert_eq!(v.total_assets(), POOL + 200 * UNIT);
    w.reg.pay(&w.buyer, &key, &(900 * UNIT), &w.usdc);
    assert_eq!(v.value_of(&key), 100 * UNIT);
    assert_eq!(v.total_assets(), POOL + 240 * UNIT);
    w.reg.pay(&w.buyer, &key, &(100 * UNIT), &w.usdc);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::Paid);
    assert_eq!(v.total_assets(), POOL + 240 * UNIT);
    v.settle(&key);
    assert_eq!(v.positions().len(), 0);
    assert_eq!(v.exposure(&w.seller), 0);
    let all = v.balance(&w.other);
    let got = v.redeem(&all, &w.other, &w.other, &0);
    assert!(POOL + 240 * UNIT - got <= 1);
}

#[test]
fn a_refused_invoice_leaves_everything_as_it_was() {
    let w = World::new();
    let p = Policy {
        max_advance_bps: 7_000,
        ..policy(&w)
    };
    let v = funded(&w, &p);
    // 75% is within the register's limit of 80% but above the vault's 70%.
    let key = offered(&w, &v, 1, 900 * UNIT);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::AdvanceTooHigh)));
    assert!(w.reg.is_free(&key), "the lock was undone");
    assert_eq!(w.balance(&w.seller), 0);
    assert_eq!(w.balance(&v.address), POOL);
    assert_eq!(v.positions().len(), 0);
    // At 70% it goes through.
    offer(&w, &key, Some(&v.address), 840 * UNIT);
    assert_eq!(v.finance(&key), 840 * UNIT);
}

#[test]
fn an_advance_above_the_registers_limit_is_refused_by_the_register() {
    let w = World::new();
    let p = Policy {
        max_advance_bps: 10_000,
        ..policy(&w)
    };
    let v = funded(&w, &p);
    let key = offered(&w, &v, 1, 1_000 * UNIT);
    assert!(v.try_finance(&key).is_err());
    assert!(w.reg.is_free(&key));
}

#[test]
fn the_offer_must_name_the_vault() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = invoice(&w, &qr(1, "100000.00"), 60);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::NotForVault)));
    offer(&w, &key, None, 900 * UNIT);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::NotForVault)));
    offer(&w, &key, Some(&w.factor), 900 * UNIT);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::NotForVault)));
    let in_euros = Ask {
        token: w.eurc.clone(),
        min_advance: 900 * UNIT,
        expires: NOW + 7 * DAY,
        financier: Some(v.address.clone()),
    };
    w.reg.ask(&w.seller, &key, &Some(in_euros));
    assert_eq!(v.try_finance(&key), Err(Ok(Error::WrongToken)));
    assert_eq!(
        v.try_finance(&BytesN::from_array(&w.env, &[5; 32])),
        Err(Ok(Error::NotFound))
    );
    assert_eq!(w.balance(&v.address), POOL);
}

#[test]
fn an_expired_offer_is_refused() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    w.env.ledger().with_mut(|l| l.timestamp = NOW + 8 * DAY);
    assert!(v.try_finance(&key).is_err());
    assert!(w.reg.is_free(&key));
}

#[test]
fn an_invoice_financed_elsewhere_is_refused() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = invoice(&w, &qr(1, "100000.00"), 60);
    offer(&w, &key, None, 900 * UNIT);
    w.reg.pledge(
        &w.factor,
        &key,
        &(900 * UNIT),
        &w.usdc,
        &pledge_registry::Level::GovSigned,
    );
    assert_eq!(v.try_finance(&key), Err(Ok(Error::NotOpen)));
}

#[test]
fn an_invoice_without_a_government_signature_is_refused() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = w.ack(1, 100_000);
    offer(&w, &key, Some(&v.address), 500 * UNIT);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::LevelTooLow)));
}

#[test]
fn test_keys_are_refused_unless_the_policy_allows_them() {
    let w = World::new();
    let strict = Policy {
        allow_test_keys: false,
        ..policy(&w)
    };
    let v = funded(&w, &strict);
    let key = offered(&w, &v, 1, 900 * UNIT);
    assert!(w.reg.record(&key).unwrap().test_key);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::TestKey)));

    // The same invoice signed with a key that is not marked as a test key.
    let real = GovKey {
        kid: w.bytes("LIVE-KEY-1"),
        test: false,
        ..World::key(&w.env)
    };
    let id = w.reg.propose(&Change::AddKey(real));
    w.env.ledger().with_mut(|l| l.timestamp = NOW + 2 * DAY);
    w.reg.execute(&id);
    let qr = Qr {
        header: r#"{"alg":"RS256","kid":"LIVE-KEY-1","typ":"JWT"}"#.into(),
        number: 2,
        ..Qr::default()
    };
    let live = w.reg.register(&w.seller, &w.qr(&qr), &(NOW + 60 * DAY));
    assert!(!w.reg.record(&live).unwrap().test_key);
    offer(&w, &live, Some(&v.address), 900 * UNIT);
    assert_eq!(v.finance(&live), 900 * UNIT);
}

#[test]
fn the_term_must_fit_the_policy() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let long = invoice(&w, &qr(1, "100000.00"), 121);
    offer(&w, &long, Some(&v.address), 900 * UNIT);
    assert_eq!(v.try_finance(&long), Err(Ok(Error::TermTooLong)));
    let edge = invoice(&w, &qr(2, "100000.00"), 120);
    offer(&w, &edge, Some(&v.address), 900 * UNIT);
    assert_eq!(v.finance(&edge), 900 * UNIT);

    // An invoice that is already due.
    let due = invoice(&w, &qr(3, "100000.00"), 1);
    offer(&w, &due, Some(&v.address), 900 * UNIT);
    later(&w, 1);
    assert_eq!(v.try_finance(&due), Err(Ok(Error::AlreadyDue)));
}

#[test]
fn one_seller_cannot_take_more_than_their_share() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    // 25% of 10,000 is 2,500: two advances of 900 fit, a third does not.
    v.finance(&offered(&w, &v, 1, 900 * UNIT));
    v.finance(&offered(&w, &v, 2, 900 * UNIT));
    let third = offered(&w, &v, 3, 900 * UNIT);
    assert_eq!(v.try_finance(&third), Err(Ok(Error::SellerLimit)));
    // A smaller advance that keeps the seller under the limit is fine.
    offer(&w, &third, Some(&v.address), 700 * UNIT);
    assert_eq!(v.finance(&third), 700 * UNIT);
    assert_eq!(v.exposure(&w.seller), 2_500 * UNIT);
    // Another seller still can.
    let theirs = Qr {
        seller: OTHER_SELLER_ID,
        ..qr(4, "100000.00")
    };
    let other = invoice(&w, &theirs, 60);
    offer(&w, &other, Some(&v.address), 900 * UNIT);
    assert_eq!(v.finance(&other), 900 * UNIT);
}

#[test]
fn the_vault_cannot_advance_money_it_does_not_have() {
    let w = World::new();
    let p = Policy {
        max_seller_bps: 10_000,
        ..policy(&w)
    };
    let v = vault_with(&w, &p);
    v.deposit(&w.other, &(500 * UNIT), &w.other, &0);
    let key = offered(&w, &v, 1, 900 * UNIT);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::NotEnoughCash)));
}

// --- Valuation and settlement ---

#[test]
fn a_disputed_position_is_written_down_until_the_dispute_ends() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    let price = v.convert_to_assets(&(UNIT * 1_000));
    bind_buyer(&w);
    w.reg.dispute(&w.buyer, &key, &symbol_short!("broken"));
    assert_eq!(v.value_of(&key), 0);
    assert_eq!(v.total_assets(), POOL - 900 * UNIT);
    assert!(v.convert_to_assets(&(UNIT * 1_000)) < price);
    w.reg.resolve(&key, &false);
    assert_eq!(v.value_of(&key), 900 * UNIT);
    assert_eq!(v.total_assets(), POOL);
}

#[test]
fn an_upheld_dispute_is_a_loss_and_the_position_settles() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    bind_buyer(&w);
    w.reg.dispute(&w.buyer, &key, &symbol_short!("fake"));
    w.reg.resolve(&key, &true);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::Cancelled);
    v.settle(&key);
    assert_eq!(v.positions().len(), 0);
    assert_eq!(v.total_assets(), POOL - 900 * UNIT);
    // The seller's limit still counts it.
    assert_eq!(v.exposure(&w.seller), 900 * UNIT);
}

#[test]
fn a_late_position_loses_its_value_over_30_days() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    later(&w, 60);
    assert_eq!(v.value_of(&key), 900 * UNIT);
    later(&w, 10);
    assert_eq!(v.value_of(&key), 600 * UNIT);
    later(&w, 20);
    assert_eq!(v.value_of(&key), 0);
    later(&w, 1);
    assert_eq!(v.value_of(&key), 0);
    assert_eq!(v.total_assets(), POOL - 900 * UNIT);
    // A late payment still arrives as cash.
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    assert_eq!(v.total_assets(), POOL + 300 * UNIT);
}

#[test]
fn only_closed_positions_settle() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    assert_eq!(v.try_settle(&key), Err(Ok(Error::UnknownPosition)));
    v.finance(&key);
    assert_eq!(v.try_settle(&key), Err(Ok(Error::NotClosed)));
    w.reg.pay(&w.buyer, &key, &(OWED / 2), &w.usdc);
    assert_eq!(v.try_settle(&key), Err(Ok(Error::NotClosed)));
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    w.env.set_auths(&[]);
    v.settle(&key);
    assert_eq!(v.try_settle(&key), Err(Ok(Error::UnknownPosition)));
    assert_eq!(v.try_value_of(&key), Err(Ok(Error::UnknownPosition)));
}

#[test]
fn a_dead_position_is_written_off_and_its_place_is_free_again() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    later(&w, 90);
    assert_eq!(v.try_settle(&key), Err(Ok(Error::NotClosed)));
    later(&w, 1);
    let (worth, if_paid) = (v.total_assets(), v.assets_if_all_paid());
    w.env.set_auths(&[]);
    v.settle(&key);
    w.env.mock_all_auths();
    assert_eq!(v.positions().len(), 0);
    assert_eq!(v.total_assets(), worth, "it already counted as nothing");
    assert_eq!(v.assets_if_all_paid(), if_paid, "it is still owed");
    // The seller is not free of it until the buyer has paid everything.
    assert_eq!(v.exposure(&w.seller), 900 * UNIT);
    assert_eq!(v.try_settle(&key), Err(Ok(Error::NotClosed)));
    w.reg.pay(&w.buyer, &key, &(OWED / 3), &w.usdc);
    v.settle(&key);
    assert_eq!(v.assets_if_all_paid(), if_paid);
    assert_eq!(v.written_off(&key).unwrap().owed, OWED - OWED / 3);
    assert_eq!(v.exposure(&w.seller), 900 * UNIT);
    w.reg.pay(&w.buyer, &key, &(OWED - OWED / 3), &w.usdc);
    v.settle(&key);
    assert_eq!(v.exposure(&w.seller), 0);
    assert_eq!(v.total_assets(), worth + OWED);
    assert_eq!(v.assets_if_all_paid(), worth + OWED);
    assert_eq!(v.try_settle(&key), Err(Ok(Error::UnknownPosition)));
}

#[test]
fn a_debt_is_forgotten_for_arrivals_after_a_year_but_never_for_the_seller() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    later(&w, 91);
    v.settle(&key);
    later(&w, 60 + 365 - 91);
    assert_eq!(v.try_settle(&key), Err(Ok(Error::NotClosed)));
    later(&w, 1);
    v.settle(&key);
    assert_eq!(v.assets_if_all_paid(), v.total_assets());
    assert_eq!(v.exposure(&w.seller), 900 * UNIT);
    // It can still be paid.
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    v.settle(&key);
    assert_eq!(v.exposure(&w.seller), 0);
    assert_eq!(v.total_assets(), POOL + 300 * UNIT);
}

/// The buyer disputes an invoice the vault gave up on, and wins.
#[test]
fn a_written_off_invoice_that_is_cancelled_stays_a_loss() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    bind_buyer(&w);
    later(&w, 91);
    v.settle(&key);
    w.reg.dispute(&w.buyer, &key, &symbol_short!("fake"));
    assert_eq!(v.try_settle(&key), Err(Ok(Error::NotClosed)));
    w.reg.resolve(&key, &true);
    v.settle(&key);
    assert_eq!(v.assets_if_all_paid(), v.total_assets());
    assert_eq!(v.try_settle(&key), Err(Ok(Error::UnknownPosition)));
    assert_eq!(v.exposure(&w.seller), 900 * UNIT);
}

#[test]
fn a_caller_can_refuse_a_worse_price() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let shares = v.preview_deposit(&POOL);
    assert_eq!(
        v.try_deposit(&w.other, &POOL, &w.other, &(shares + 1)),
        Err(Ok(Error::PriceMoved))
    );
    assert_eq!(v.deposit(&w.other, &POOL, &w.other, &shares), shares);
    let assets = v.preview_redeem(&shares);
    assert_eq!(
        v.try_redeem(&shares, &w.other, &w.other, &(assets + 1)),
        Err(Ok(Error::PriceMoved))
    );
    assert_eq!(v.redeem(&shares, &w.other, &w.other, &assets), assets);
}
