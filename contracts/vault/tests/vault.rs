//! The vault against the real register.
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use pledge_registry::{AckClaim, Ask, Change, GovKey, Status};
use pledge_vault::{Error, Policy, Vault, VaultClient, MAX_POSITIONS};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, MuxedAddress,
};

/// What the buyer owes on a 100,000 INR invoice at the mock rate.
const OWED: i128 = 1_200 * UNIT;
const POOL: i128 = 10_000 * UNIT;
const OTHER_SELLER_ID: &str = "29CCCCC0000C1ZT";

fn policy(w: &World) -> Policy {
    Policy {
        registry: w.id.clone(),
        asset: w.usdc.clone(),
        min_level: 3,
        min_advance: UNIT,
        max_advance_bps: 8_000,
        max_seller_bps: 2_500,
        max_term_days: 120,
        allow_test_keys: true,
    }
}

fn vault_with(w: &World, p: &Policy) -> VaultClient<'static> {
    let id = w.env.register(Vault, (p,));
    VaultClient::new(&w.env, &id)
}

/// A vault with 10,000 USDC from one depositor, `w.other`.
fn funded(w: &World, p: &Policy) -> VaultClient<'static> {
    let v = vault_with(w, p);
    v.deposit(&w.other, &POOL, &w.other);
    v
}

/// A government-signed invoice from `seller`, due in `days`.
fn invoice(w: &World, seller: &'static str, n: u32, days: u64) -> BytesN<32> {
    let who = seller_account(w, seller);
    let qr = Qr {
        seller,
        number: n,
        ..Qr::default()
    };
    w.reg.register(&who, &w.qr(&qr), &(NOW + days * DAY))
}

fn seller_account(w: &World, id: &str) -> Address {
    if id == SELLER_ID {
        return w.seller.clone();
    }
    let hash = w.hash_id(id);
    match w.reg.binding(&pledge_registry::Jurisdiction::India, &hash) {
        Some(a) => a,
        None => {
            let a = Address::generate(&w.env);
            w.reg.bind(&a, &pledge_registry::Jurisdiction::India, &hash);
            a
        }
    }
}

fn offer(w: &World, key: &BytesN<32>, to: Option<&Address>, advance: i128) {
    let seller = w.reg.record(key).unwrap().seller;
    let ask = Ask {
        token: w.usdc.clone(),
        min_advance: advance,
        expires: NOW + 7 * DAY,
        financier: to.cloned(),
    };
    w.reg.ask(&seller, key, &Some(ask));
}

/// An invoice offered to the vault at `advance`.
fn offered(w: &World, v: &VaultClient, n: u32, advance: i128) -> BytesN<32> {
    let key = invoice(w, SELLER_ID, n, 60);
    offer(w, &key, Some(&v.address), advance);
    key
}

/// Lets `w.buyer` dispute government-signed invoices, which name the buyer
/// by tax identifier.
fn bind_buyer(w: &World) {
    w.reg.bind(
        &w.buyer,
        &pledge_registry::Jurisdiction::India,
        &w.hash_id(BUYER_ID),
    );
}

fn usdc(w: &World, who: &Address) -> i128 {
    TokenClient::new(&w.env, &w.usdc).balance(who)
}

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
            min_level: 4,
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
    let shares = v.deposit(&w.other, &POOL, &w.other);
    assert_eq!(shares, POOL * 1_000);
    assert_eq!(v.balance(&w.other), shares);
    assert_eq!(v.total_assets(), POOL);
    assert_eq!(v.convert_to_assets(&shares), POOL);
    assert_eq!(v.max_redeem(&w.other), shares);

    let receiver = Address::generate(&w.env);
    assert_eq!(v.preview_redeem(&(shares / 4)), POOL / 4);
    assert_eq!(v.redeem(&(shares / 4), &receiver, &w.other), POOL / 4);
    assert_eq!(usdc(&w, &receiver), POOL / 4);
    assert_eq!(v.total_assets(), POOL * 3 / 4);
}

#[test]
fn deposit_and_redeem_refuse_bad_amounts() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    assert_eq!(
        v.try_deposit(&w.other, &0, &w.other),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        v.try_redeem(&0, &w.other, &w.other),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        v.try_redeem(&1, &w.factor, &w.factor),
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
        v.redeem(&500, &friend, &friend),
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
    assert_eq!(usdc(&w, &v.address), cash);
    assert_eq!(v.total_assets(), POOL);
    let all = v.balance(&w.other);
    assert_eq!(
        v.try_redeem(&all, &w.other, &w.other),
        Err(Ok(Error::NotEnoughCash))
    );
    let max = v.max_redeem(&w.other);
    assert!(max < all);
    let got = v.redeem(&max, &w.other, &w.other);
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
    v.deposit(&attacker, &1, &attacker);
    TokenClient::new(&w.env, &w.usdc).transfer(&attacker, &v.address, &POOL);
    let shares = v.deposit(&victim, &POOL, &victim);
    assert!(shares > 0);

    let got = v.redeem(&shares, &victim, &victim);
    let attacker_shares = v.balance(&attacker);
    let back = v.redeem(&attacker_shares, &attacker, &attacker);
    // The victim loses under 0.1%; the attacker loses about half the donation.
    assert!(POOL - got < POOL / 1_000, "victim lost {}", POOL - got);
    assert!(back < (POOL + 1) * 6 / 10, "attacker got back {back}");
    assert!(POOL + 1 - back > POOL - got);
}

#[test]
fn a_deposit_too_small_for_one_share_unit_is_refused() {
    let w = World::new();
    let v = vault_with(&w, &policy(&w));
    let attacker = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.usdc).mint(&attacker, &(POOL * 10));
    TokenClient::new(&w.env, &w.usdc).transfer(&attacker, &v.address, &(POOL * 10));
    assert_eq!(
        v.try_deposit(&w.other, &1, &w.other),
        Err(Ok(Error::ZeroShares))
    );
    assert_eq!(usdc(&w, &w.other), 1_000_000 * UNIT);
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
    assert_eq!(usdc(&w, &w.seller), 900 * UNIT);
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
    let got = v.redeem(&all, &w.other, &w.other);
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
    assert_eq!(usdc(&w, &w.seller), 0);
    assert_eq!(usdc(&w, &v.address), POOL);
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
    let key = invoice(&w, SELLER_ID, 1, 60);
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
    assert_eq!(usdc(&w, &v.address), POOL);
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
    let key = invoice(&w, SELLER_ID, 1, 60);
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
fn weaker_proof_than_the_policy_is_refused() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = w.ack(1, 100_000);
    offer(&w, &key, Some(&v.address), 500 * UNIT);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::LevelTooLow)));
    // A vault that accepts buyer-acknowledged invoices takes it.
    let lenient = funded(
        &w,
        &Policy {
            min_level: 1,
            ..policy(&w)
        },
    );
    offer(&w, &key, Some(&lenient.address), 500 * UNIT);
    assert_eq!(lenient.finance(&key), 500 * UNIT);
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
    let long = invoice(&w, SELLER_ID, 1, 121);
    offer(&w, &long, Some(&v.address), 900 * UNIT);
    assert_eq!(v.try_finance(&long), Err(Ok(Error::TermTooLong)));
    let edge = invoice(&w, SELLER_ID, 2, 120);
    offer(&w, &edge, Some(&v.address), 900 * UNIT);
    assert_eq!(v.finance(&edge), 900 * UNIT);

    // An invoice that is already due.
    let lenient = funded(
        &w,
        &Policy {
            min_level: 1,
            ..policy(&w)
        },
    );
    let claim = AckClaim {
        due: NOW,
        ..w.claim(3, 100_000)
    };
    let due = w.reg.ack(&w.buyer, &claim);
    offer(&w, &due, Some(&lenient.address), 500 * UNIT);
    assert_eq!(lenient.try_finance(&due), Err(Ok(Error::AlreadyDue)));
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
    let other = invoice(&w, OTHER_SELLER_ID, 4, 60);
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
    v.deposit(&w.other, &(500 * UNIT), &w.other);
    let key = offered(&w, &v, 1, 900 * UNIT);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::NotEnoughCash)));
}

#[test]
fn the_vault_holds_at_most_64_open_positions() {
    let w = World::new();
    w.env.cost_estimate().budget().reset_unlimited();
    let p = Policy {
        min_level: 1,
        max_seller_bps: 10_000,
        ..policy(&w)
    };
    let v = funded(&w, &p);
    for n in 0..MAX_POSITIONS as u8 {
        let key = w.ack(n, 1_000);
        offer(&w, &key, Some(&v.address), UNIT);
        v.finance(&key);
    }
    let key = w.ack(200, 1_000);
    offer(&w, &key, Some(&v.address), UNIT);
    assert_eq!(v.try_finance(&key), Err(Ok(Error::Full)));
    assert_eq!(v.total_assets(), POOL);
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
fn a_late_position_is_written_down_after_30_days() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    let due = NOW + 60 * DAY;
    w.env.ledger().with_mut(|l| l.timestamp = due + 30 * DAY);
    assert_eq!(v.value_of(&key), 900 * UNIT);
    w.env
        .ledger()
        .with_mut(|l| l.timestamp = due + 30 * DAY + 1);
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

/// Tiny invoices that nobody ever pays would otherwise keep the vault full.
#[test]
fn a_dead_position_is_written_off_and_its_place_is_free_again() {
    let w = World::new();
    w.env.cost_estimate().budget().reset_unlimited();
    let v = funded(&w, &policy(&w));
    let crumb = offered(&w, &v, 500, UNIT - 1);
    assert_eq!(v.try_finance(&crumb), Err(Ok(Error::AdvanceTooSmall)));
    let keys: Vec<_> = (1..=MAX_POSITIONS)
        .map(|n| {
            let key = offered(&w, &v, n, UNIT);
            v.finance(&key);
            key
        })
        .collect();
    let next = offered(&w, &v, 100, UNIT);
    assert_eq!(v.try_finance(&next), Err(Ok(Error::Full)));

    let late = NOW + 90 * DAY + 1;
    w.env.ledger().with_mut(|l| l.timestamp = late - 1);
    assert_eq!(v.try_settle(&keys[0]), Err(Ok(Error::NotClosed)));
    w.env.ledger().with_mut(|l| l.timestamp = late);
    let worth = v.total_assets();
    w.env.set_auths(&[]);
    v.settle(&keys[0]);
    w.env.mock_all_auths();
    assert_eq!(v.positions().len(), MAX_POSITIONS - 1);
    assert_eq!(v.total_assets(), worth, "it already counted as nothing");
    // The seller is not free of it until the buyer pays.
    let owed = MAX_POSITIONS as i128 * UNIT;
    assert_eq!(v.exposure(&w.seller), owed);
    assert_eq!(v.try_settle(&keys[0]), Err(Ok(Error::NotClosed)));
    w.reg.pay(&w.buyer, &keys[0], &OWED, &w.usdc);
    v.settle(&keys[0]);
    assert_eq!(v.exposure(&w.seller), owed - UNIT);
    assert_eq!(v.total_assets(), worth + OWED);
    assert_eq!(v.try_settle(&keys[0]), Err(Ok(Error::UnknownPosition)));
}

// --- People who try to take the depositors' money ---

/// A visitor who deposits as much as the pool holds, and leaves again.
fn visit(w: &World, v: &VaultClient, event: impl Fn()) -> i128 {
    let visitor = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.usdc).mint(&visitor, &POOL);
    let shares = v.deposit(&visitor, &POOL, &visitor);
    event();
    let out = shares.min(v.max_redeem(&visitor));
    v.redeem(&out, &visitor, &visitor);
    assert_eq!(v.balance(&visitor), 0);
    usdc(w, &visitor) - POOL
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
    let all = v.balance(&w.other);
    let got = v.redeem(&all, &w.other, &w.other);
    assert!(POOL + 300 * UNIT - got <= 2);
}

#[test]
fn arriving_just_before_a_dispute_ends_earns_nothing() {
    let w = World::new();
    let v = funded(&w, &policy(&w));
    let key = offered(&w, &v, 1, 900 * UNIT);
    v.finance(&key);
    bind_buyer(&w);
    w.reg.dispute(&w.buyer, &key, &symbol_short!("broken"));
    w.env.ledger().with_mut(|l| l.timestamp = NOW + 30 * DAY);
    let gain = visit(&w, &v, || w.reg.lapse(&key));
    assert!(gain <= 0, "{gain}");
    let all = v.balance(&w.other);
    assert!(v.convert_to_assets(&all) >= POOL - 1);
}
