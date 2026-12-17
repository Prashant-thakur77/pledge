mod common;
use common::*;
use pledge_registry::*;
use soroban_sdk::{symbol_short, testutils::Ledger, Address, BytesN};

#[test]
fn from_acknowledgement_to_payment() {
    let w = World::new();
    let key = w.offered();
    assert!(w.reg.is_free(&key));
    assert_eq!(w.reg.level_of(&key), Some(Level::BuyerAcked));
    assert_eq!(w.reg.quote_max_advance(&key, &w.usdc), 800 * UNIT);

    let before = w.balance(&w.factor);
    let receipt = w
        .reg
        .pledge(&w.factor, &key, &(750 * UNIT), &w.usdc, &Level::BuyerAcked);
    assert_eq!((receipt.advance, receipt.owed), (750 * UNIT, 1000 * UNIT));
    assert_eq!(w.balance(&w.seller), 750 * UNIT);
    assert_eq!(w.balance(&w.factor), before - 750 * UNIT);
    assert!(!w.reg.is_free(&key));
    assert_eq!(w.reg.owner_of(&key), Some(w.factor.clone()));
    assert_eq!(w.reg.exposure(&w.seller, &symbol_short!("USD")), 100_000);

    assert_eq!(
        w.reg.pay(&w.buyer, &key, &(400 * UNIT), &w.usdc),
        400 * UNIT
    );
    assert_eq!(w.reg.record(&key).unwrap().status, Status::PartiallyPaid);
    // Only the 600 still owed are taken.
    let before = w.balance(&w.buyer);
    assert_eq!(
        w.reg.pay(&w.buyer, &key, &(5000 * UNIT), &w.usdc),
        600 * UNIT
    );
    assert_eq!(w.balance(&w.buyer), before - 600 * UNIT);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::Paid);
    assert_eq!(w.reg.exposure(&w.seller, &symbol_short!("USD")), 0);
    assert_eq!(
        w.reg.try_pay(&w.buyer, &key, &1, &w.usdc),
        Err(Ok(Error::NothingOwed))
    );
    assert_eq!(w.balance(&w.id), 0);
}

#[test]
fn a_second_financier_is_refused_in_every_state() {
    let w = World::new();
    let try_second = |key: &BytesN<32>| {
        w.reg
            .try_pledge(&w.other, key, &UNIT, &w.usdc, &Level::Unverified)
    };
    let key = w.pledged();
    assert_eq!(try_second(&key), Err(Ok(Error::AlreadyPledged)));
    w.reg.pay(&w.buyer, &key, &UNIT, &w.usdc);
    assert_eq!(try_second(&key), Err(Ok(Error::AlreadyPledged)));
    assert_eq!(
        w.reg.try_ask(&w.seller, &key, &w.terms(1)),
        Err(Ok(Error::AlreadyPledged))
    );
    w.reg.dispute(&w.buyer, &key, &symbol_short!("QUALITY"));
    assert_eq!(try_second(&key), Err(Ok(Error::Disputed)));
    w.reg.resolve(&key, &false);
    w.reg.release(&w.factor, &key);
    assert_eq!(try_second(&key), Err(Ok(Error::Closed)));
    assert_eq!(
        w.reg.try_ack(&w.buyer, &w.claim(1, 100_000)),
        Err(Ok(Error::AlreadyRegistered))
    );
}

#[test]
fn the_seller_sets_the_terms() {
    let w = World::new();
    let key = w.ack(1, 100_000);
    let pledge = |who: &Address, advance: i128, token: &Address| {
        w.reg
            .try_pledge(who, &key, &advance, token, &Level::Unverified)
    };
    let refused = Err(Ok(Error::NotOffered));
    assert_eq!(pledge(&w.factor, UNIT, &w.usdc), refused);

    w.reg.ask(&w.seller, &key, &w.terms(500 * UNIT));
    assert_eq!(pledge(&w.factor, 499 * UNIT, &w.usdc), refused);
    assert_eq!(pledge(&w.factor, 500 * UNIT, &w.eurc), refused);
    w.reg.ask(&w.seller, &key, &None);
    assert_eq!(pledge(&w.factor, 500 * UNIT, &w.usdc), refused);

    let named = Ask {
        financier: Some(w.other.clone()),
        ..w.terms(500 * UNIT).unwrap()
    };
    w.reg.ask(&w.seller, &key, &Some(named.clone()));
    assert_eq!(pledge(&w.factor, 500 * UNIT, &w.usdc), refused);
    w.env.ledger().set_timestamp(named.expires + 1);
    assert_eq!(pledge(&w.other, 500 * UNIT, &w.usdc), refused);
    w.env.ledger().set_timestamp(named.expires);
    assert!(pledge(&w.other, 500 * UNIT, &w.usdc).is_ok());
}

#[test]
fn bad_offers_are_refused() {
    let w = World::new();
    let key = w.ack(1, 100_000);
    assert_eq!(
        w.reg.try_ask(&w.other, &key, &w.terms(1)),
        Err(Ok(Error::NotSeller))
    );
    assert_eq!(
        w.reg.try_ask(&w.seller, &key, &w.terms(0)),
        Err(Ok(Error::BadAmount))
    );
    let foreign = Ask {
        token: w.other.clone(),
        ..w.terms(1).unwrap()
    };
    assert_eq!(
        w.reg.try_ask(&w.seller, &key, &Some(foreign)),
        Err(Ok(Error::Unsupported))
    );
    let missing = BytesN::from_array(&w.env, &[0; 32]);
    assert_eq!(
        w.reg.try_ask(&w.seller, &missing, &None),
        Err(Ok(Error::NotFound))
    );
    assert!(!w.reg.is_free(&missing));
}

#[test]
fn financiers_choose_their_minimum_level() {
    let w = World::new();
    let key = w.offered();
    for level in [Level::IssuerSigned, Level::GovSigned] {
        assert_eq!(
            w.reg.try_pledge(&w.factor, &key, &UNIT, &w.usdc, &level),
            Err(Ok(Error::LevelTooLow))
        );
    }
}

#[test]
fn payments_follow_the_position() {
    let w = World::new();
    let key = w.pledged();
    assert_eq!(
        w.reg.try_transfer_pledge(&w.other, &key, &w.other),
        Err(Ok(Error::NotOwner))
    );
    w.reg.transfer_pledge(&w.factor, &key, &w.other);
    assert_eq!(w.reg.owner_of(&key), Some(w.other.clone()));
    let (factor, other) = (w.balance(&w.factor), w.balance(&w.other));
    w.reg.pay(&w.buyer, &key, &(10 * UNIT), &w.usdc);
    assert_eq!(
        (w.balance(&w.factor), w.balance(&w.other)),
        (factor, other + 10 * UNIT)
    );
    assert_eq!(w.reg.try_release(&w.factor, &key), Err(Ok(Error::NotOwner)));
    w.reg.release(&w.other, &key);
    assert_eq!(w.reg.exposure(&w.seller, &symbol_short!("USD")), 0);
    assert_eq!(w.reg.try_release(&w.other, &key), Err(Ok(Error::Closed)));
}

#[test]
fn payments_need_the_right_token_and_amount() {
    let w = World::new();
    let key = w.offered();
    assert_eq!(
        w.reg.try_pay(&w.buyer, &key, &1, &w.usdc),
        Err(Ok(Error::NothingOwed))
    );
    w.reg
        .pledge(&w.factor, &key, &UNIT, &w.usdc, &Level::Unverified);
    assert_eq!(
        w.reg.try_pay(&w.buyer, &key, &1, &w.eurc),
        Err(Ok(Error::Unsupported))
    );
    for amount in [0, -1, i128::MIN] {
        assert_eq!(
            w.reg.try_pay(&w.buyer, &key, &amount, &w.usdc),
            Err(Ok(Error::BadAmount))
        );
    }
}

#[test]
fn only_the_buyer_can_dispute() {
    let w = World::new();
    let key = w.pledged();
    let why = symbol_short!("FAKE");
    assert_eq!(
        w.reg.try_dispute(&w.other, &key, &why),
        Err(Ok(Error::NotBuyer))
    );
    assert_eq!(w.reg.try_resolve(&key, &true), Err(Ok(Error::NotDisputed)));
    w.reg.dispute(&w.buyer, &key, &why);
    assert_eq!(
        w.reg.try_dispute(&w.buyer, &key, &why),
        Err(Ok(Error::Disputed))
    );
    assert_eq!(
        w.reg.try_pay(&w.buyer, &key, &1, &w.usdc),
        Err(Ok(Error::Disputed))
    );
    assert_eq!(
        w.reg.try_transfer_pledge(&w.factor, &key, &w.other),
        Err(Ok(Error::Disputed))
    );
    w.reg.resolve(&key, &true);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::Cancelled);
    assert_eq!(w.reg.exposure(&w.seller, &symbol_short!("USD")), 0);
    assert_eq!(
        w.reg.try_dispute(&w.buyer, &key, &why),
        Err(Ok(Error::Closed))
    );
}

#[test]
fn a_rejected_dispute_restores_the_state() {
    for want in [Status::Registered, Status::Pledged, Status::PartiallyPaid] {
        let w = World::new();
        let key = w.offered();
        if want != Status::Registered {
            w.reg
                .pledge(&w.factor, &key, &UNIT, &w.usdc, &Level::Unverified);
        }
        if want == Status::PartiallyPaid {
            w.reg.pay(&w.buyer, &key, &1, &w.usdc);
        }
        let why = symbol_short!("LATE");
        w.reg.dispute(&w.buyer, &key, &why);
        assert_eq!(w.reg.record(&key).unwrap().status, Status::Disputed);
        w.reg.resolve(&key, &false);
        assert_eq!(w.reg.record(&key).unwrap().status, want);
        // The decision is final, so a buyer cannot freeze the invoice again.
        assert_eq!(
            w.reg.try_dispute(&w.buyer, &key, &why),
            Err(Ok(Error::AlreadyDecided))
        );
    }
}

#[test]
fn an_undecided_dispute_ends_after_thirty_days() {
    let w = World::new();
    let key = w.pledged();
    assert_eq!(w.reg.try_lapse(&key), Err(Ok(Error::NotDisputed)));
    w.reg.dispute(&w.buyer, &key, &symbol_short!("FAKE"));
    w.env.ledger().set_timestamp(NOW + 30 * DAY - 1);
    assert_eq!(w.reg.try_lapse(&key), Err(Ok(Error::TimelockActive)));
    w.env.ledger().set_timestamp(NOW + 30 * DAY);
    w.reg.lapse(&key);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::Pledged);
    w.reg.pay(&w.buyer, &key, &(1000 * UNIT), &w.usdc);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::Paid);
}

#[test]
fn a_bound_buyer_can_dispute_a_government_invoice() {
    let w = World::new();
    let key = w.reg.register(&w.seller, &w.qr(&Qr::default()), &0);
    let why = symbol_short!("RETURNED");
    assert_eq!(
        w.reg.try_dispute(&w.buyer, &key, &why),
        Err(Ok(Error::NotBuyer))
    );
    w.reg
        .bind(&w.buyer, &Jurisdiction::India, &w.hash_id(BUYER_ID));
    w.reg.dispute(&w.buyer, &key, &why);
}

#[test]
fn cancelled_invoices_stay_used() {
    let w = World::new();
    let key = w.offered();
    assert_eq!(w.reg.try_cancel(&w.other, &key), Err(Ok(Error::NotSeller)));
    w.reg.cancel(&w.seller, &key);
    assert!(!w.reg.is_free(&key));
    assert_eq!(w.reg.try_cancel(&w.seller, &key), Err(Ok(Error::Closed)));
    assert_eq!(
        w.reg.try_ack(&w.buyer, &w.claim(1, 5)),
        Err(Ok(Error::AlreadyRegistered))
    );
}

#[test]
fn unverified_invoices_are_marked_and_counted() {
    let w = World::new();
    let claim = PlainClaim {
        commitment: BytesN::from_array(&w.env, &[9; 32]),
        buyer_ref: BytesN::from_array(&w.env, &[8; 32]),
        face: 5_000,
        currency: symbol_short!("USD"),
    };
    let key = w.reg.register(&w.seller, &Evidence::Unverified(claim), &0);
    assert_eq!(w.reg.level_of(&key), Some(Level::Unverified));
    assert_eq!(w.reg.exposure(&w.seller, &symbol_short!("USD")), 0);
    w.reg.ask(&w.seller, &key, &w.terms(1));
    w.reg
        .pledge(&w.factor, &key, &UNIT, &w.usdc, &Level::Unverified);
    assert_eq!(w.reg.exposure(&w.seller, &symbol_short!("USD")), 5_000);
}

#[test]
fn government_invoices_do_not_count_as_exposure() {
    let w = World::new();
    let key = w.reg.register(&w.seller, &w.qr(&Qr::default()), &0);
    w.reg.ask(&w.seller, &key, &w.terms(1));
    w.reg
        .pledge(&w.factor, &key, &UNIT, &w.usdc, &Level::GovSigned);
    assert_eq!(w.reg.exposure(&w.seller, &symbol_short!("INR")), 0);
    w.reg.release(&w.factor, &key);
    assert_eq!(w.reg.exposure(&w.seller, &symbol_short!("INR")), 0);
}

/// The amount of a Brazilian invoice is the seller's word, so it counts too.
#[test]
fn every_unsigned_amount_counts_as_exposure() {
    let w = World::new();
    let brl = symbol_short!("BRL");
    let open = || w.reg.exposure(&w.seller, &brl);
    w.reg.bind(
        &w.seller,
        &Jurisdiction::Brazil,
        &w.hash_id("11111111000191"),
    );
    let claim = NfeClaim {
        chave: w.bytes("35240111111111000191550010000001231000000428"),
        buyer_ref: BytesN::from_array(&w.env, &[3; 32]),
        face: 150_000,
    };
    let key = w.reg.register(&w.seller, &Evidence::BrazilNfe(claim), &0);
    w.reg.ask(&w.seller, &key, &w.terms(1));
    assert_eq!(open(), 0);
    w.reg
        .pledge(&w.factor, &key, &UNIT, &w.usdc, &Level::IssuerSigned);
    assert_eq!(open(), 150_000);
    w.reg.release(&w.factor, &key);
    assert_eq!(open(), 0);
}

#[test]
fn identifiers_belong_to_one_account() {
    let w = World::new();
    let id = w.hash_id(SELLER_ID);
    let j = Jurisdiction::India;
    w.reg.bind(&w.seller, &j, &id); // repeating is harmless
    assert_eq!(
        w.reg.try_bind(&w.other, &j, &id),
        Err(Ok(Error::AlreadyBound))
    );
    assert_eq!(w.reg.binding(&Jurisdiction::Brazil, &id), None);
    w.reg.unbind(&j, &id);
    w.reg.bind(&w.other, &j, &id);
    assert_eq!(w.reg.binding(&j, &id), Some(w.other.clone()));
}

#[test]
fn anyone_can_keep_a_record_alive() {
    use soroban_sdk::testutils::storage::Persistent;
    let w = World::new();
    let key = w.pledged();
    let missing = BytesN::from_array(&w.env, &[0; 32]);
    assert_eq!(w.reg.try_bump(&missing), Err(Ok(Error::NotFound)));
    // The longest-lived entry stands in for the record, whose slot is private.
    let longest = || {
        w.env.as_contract(&w.id, || {
            let entries = w.env.storage().persistent();
            let keys = entries.all().keys();
            let own = keys.iter().filter(|k| entries.has(k));
            own.map(|k| entries.get_ttl(&k)).max().unwrap()
        })
    };
    let fresh = longest();
    w.env
        .ledger()
        .with_mut(|l| l.sequence_number += fresh - 1000);
    assert_eq!(longest(), 1000);
    w.reg.bump(&key);
    assert_eq!(longest(), 120 * 17_280);
}
