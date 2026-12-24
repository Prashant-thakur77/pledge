//! The passport against the real register.
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use pledge_passport::{Error, History, Passport, PassportClient, Seen, Subject};
use pledge_registry::{Evidence, Jurisdiction, Level, NfeClaim};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, BytesN,
};

/// What the buyer owes on a 100,000 INR invoice at the mock rate.
const OWED: i128 = 1_200 * UNIT;

/// What an e-invoice carries in place of an export buyer's tax number.
const NO_TAX_NUMBER: &str = "URP";
const MIN_TERM: u64 = 15 * DAY;

fn passport(w: &World) -> PassportClient<'static> {
    let arguments = (&w.id, w.hash_id(NO_TAX_NUMBER), MIN_TERM);
    PassportClient::new(&w.env, &w.env.register(Passport, arguments))
}

/// A government-signed test invoice, due in `days`, financed by `w.factor`.
fn financed(w: &World, n: u32, days: u64) -> BytesN<32> {
    let key = registered(w, n, days);
    w.reg.ask(&w.seller, &key, &w.terms(UNIT));
    w.reg
        .pledge(&w.factor, &key, &(800 * UNIT), &w.usdc, &Level::Unverified);
    key
}

fn registered(w: &World, n: u32, days: u64) -> BytesN<32> {
    let qr = Qr {
        number: n,
        ..Qr::default()
    };
    w.reg.register(&w.seller, &w.qr(&qr), &(NOW + days * DAY))
}

fn at(w: &World, days: u64) {
    w.env.ledger().with_mut(|l| l.timestamp = NOW + days * DAY);
}

fn buyer(w: &World, p: &PassportClient, key: &BytesN<32>) -> History {
    p.history(&Subject::Buyer(w.reg.record(key).unwrap().buyer_ref))
}

fn seller(w: &World, p: &PassportClient) -> History {
    p.history(&Subject::Seller(w.seller.clone()))
}

#[test]
fn an_unknown_or_unfinanced_invoice_says_nothing() {
    let w = World::new();
    let p = passport(&w);
    let none = BytesN::from_array(&w.env, &[9; 32]);
    assert_eq!(p.try_observe(&none), Err(Ok(Error::NotFound)));
    let key = registered(&w, 1, 60);
    assert_eq!(p.try_observe(&key), Err(Ok(Error::NotFinanced)));
    assert_eq!(seller(&w, &p), History::default());
}

#[test]
fn a_payment_seen_before_the_due_date_counts_as_paid_by_due() {
    let w = World::new();
    let p = passport(&w);
    let key = financed(&w, 1, 60);
    at(&w, 10);
    let first = p.observe(&key);
    assert_eq!(
        first,
        Seen {
            counted: true,
            ..Seen::default()
        }
    );
    at(&w, 59);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    p.observe(&key);
    // Seeing it again changes nothing.
    p.observe(&key);
    at(&w, 90);
    p.observe(&key);
    let h = buyer(&w, &p, &key);
    assert_eq!(h.financed, 1);
    assert_eq!(h.paid_by_due, 1);
    assert_eq!(h.paid_late + h.paid_time_unknown + h.overdue, 0);
    assert_eq!(
        h.test_keys, 1,
        "the test invoices are signed with a TEST key"
    );
    assert_eq!((h.first, h.last), (NOW + 10 * DAY, NOW + 59 * DAY));
    assert_eq!(
        seller(&w, &p),
        h,
        "the seller's history counts the same invoice"
    );
}

#[test]
fn an_invoice_seen_overdue_and_then_paid_counts_as_paid_late() {
    let w = World::new();
    let p = passport(&w);
    let key = financed(&w, 1, 30);
    at(&w, 30);
    // On the due date it is not yet late.
    assert!(!p.observe(&key).overdue);
    at(&w, 31);
    assert!(p.observe(&key).overdue);
    w.reg.pay(&w.buyer, &key, &(OWED / 2), &w.usdc);
    p.observe(&key);
    w.reg.pay(&w.buyer, &key, &(OWED / 2), &w.usdc);
    assert!(p.observe(&key).done);
    let h = buyer(&w, &p, &key);
    assert_eq!((h.overdue, h.paid_late, h.paid_by_due), (1, 1, 0));
}

#[test]
fn a_payment_first_seen_after_the_due_date_has_no_known_time() {
    let w = World::new();
    let p = passport(&w);
    let key = financed(&w, 1, 30);
    at(&w, 20);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    at(&w, 40);
    p.observe(&key);
    let h = buyer(&w, &p, &key);
    assert_eq!(
        (
            h.financed,
            h.paid_by_due,
            h.paid_late,
            h.paid_time_unknown,
            h.overdue
        ),
        (1, 0, 0, 1, 0)
    );
}

#[test]
fn disputes_and_releases_are_counted_once() {
    let w = World::new();
    let p = passport(&w);
    w.reg
        .bind(&w.buyer, &Jurisdiction::India, &w.hash_id(BUYER_ID));
    let disputed = financed(&w, 1, 30);
    let released = financed(&w, 2, 60);
    w.reg
        .dispute(&w.buyer, &disputed, &soroban_sdk::symbol_short!("quality"));
    p.observe(&disputed);
    at(&w, 40);
    // A disputed invoice past its date is contested, not overdue.
    assert!(!p.observe(&disputed).overdue);
    w.reg.release(&w.factor, &released);
    p.observe(&released);
    p.observe(&released);
    let h = seller(&w, &p);
    assert_eq!(
        (h.financed, h.disputed, h.closed_elsewhere, h.overdue),
        (2, 1, 1, 0)
    );
}

#[test]
fn each_buyer_and_seller_has_its_own_history() {
    let w = World::new();
    let p = passport(&w);
    let indian = financed(&w, 1, 30);
    // The buyer that acknowledged this one is known by its hashed account.
    let acked = w.pledged();
    at(&w, 20);
    w.reg.pay(&w.buyer, &indian, &OWED, &w.usdc);
    p.observe(&indian);
    p.observe(&acked);
    let a = buyer(&w, &p, &indian);
    let b = buyer(&w, &p, &acked);
    assert_ne!(
        w.reg.record(&indian).unwrap().buyer_ref,
        w.reg.record(&acked).unwrap().buyer_ref
    );
    assert_eq!((a.financed, a.paid_by_due), (1, 1));
    assert_eq!((b.financed, b.paid_by_due, b.test_keys), (1, 0, 0));
    assert_eq!(seller(&w, &p).financed, 2);
}

#[test]
fn a_stranger_cannot_touch_a_buyers_history() {
    let w = World::new();
    let p = passport(&w);
    let honest = financed(&w, 1, 60);
    p.observe(&honest);
    let victim = w.hash_id(BUYER_ID);
    let before = buyer(&w, &p, &honest);
    // The salt is public, so anyone can write down any company's reference.
    let (alias, stranger) = (Address::generate(&w.env), Address::generate(&w.env));
    soroban_sdk::token::StellarAssetClient::new(&w.env, &w.usdc).mint(&stranger, &100);
    for n in 0..3 {
        let key = w.self_dealt(&alias, &stranger, n, &victim, 1, 1);
        assert_eq!(p.try_observe(&key), Err(Ok(Error::NotProven)));
    }
    assert_eq!(buyer(&w, &p, &honest), before);
    assert_eq!(p.history(&Subject::Seller(alias)), History::default());
}

#[test]
fn a_document_number_counts_for_its_seller_only() {
    let w = World::new();
    let p = passport(&w);
    let number = chave(BODY);
    w.reg
        .bind(&w.seller, &Jurisdiction::Brazil, &w.hash_id(&number[6..20]));
    let claim = NfeClaim {
        chave: w.bytes(&number),
        buyer_ref: w.hash_id(BUYER_ID),
        face: 1_000_000,
    };
    let key = w
        .reg
        .register(&w.seller, &Evidence::BrazilNfe(claim), &(NOW + 30 * DAY));
    w.reg.ask(&w.seller, &key, &w.terms(1));
    w.reg
        .pledge(&w.factor, &key, &1, &w.usdc, &Level::IssuerSigned);
    p.observe(&key);
    assert_eq!(seller(&w, &p).financed, 1);
    assert_eq!(buyer(&w, &p, &key), History::default());
}

#[test]
fn an_export_buyer_without_a_tax_number_is_nobody() {
    let w = World::new();
    let p = passport(&w);
    let qr = Qr {
        buyer: NO_TAX_NUMBER,
        ..Qr::default()
    };
    let key = w.reg.register(&w.seller, &w.qr(&qr), &(NOW + 30 * DAY));
    w.reg.ask(&w.seller, &key, &w.terms(UNIT));
    w.reg
        .pledge(&w.factor, &key, &(800 * UNIT), &w.usdc, &Level::GovSigned);
    at(&w, 31);
    assert!(p.observe(&key).overdue);
    assert_eq!(buyer(&w, &p, &key), History::default());
    assert_eq!(seller(&w, &p).overdue, 1);
}

#[test]
fn a_due_date_nobody_could_have_agreed_to_makes_no_one_late() {
    let w = World::new();
    let p = passport(&w);
    // Issued a week ago and "due" in two days: under the 15 days this passport asks for.
    let key = financed(&w, 1, 2);
    let acked = w.pledged();
    at(&w, 10);
    assert!(!p.observe(&key).overdue);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    p.observe(&key);
    let h = buyer(&w, &p, &key);
    assert_eq!(
        (h.financed, h.overdue, h.paid_by_due, h.paid_time_unknown),
        (1, 0, 0, 1)
    );
    // A buyer that signed for the date itself is held to it.
    at(&w, 61);
    assert!(p.observe(&acked).overdue);
}

#[test]
fn the_passport_names_its_register_and_its_shortest_term() {
    let w = World::new();
    let p = passport(&w);
    assert_eq!((p.registry(), p.min_term()), (w.id, MIN_TERM));
}
