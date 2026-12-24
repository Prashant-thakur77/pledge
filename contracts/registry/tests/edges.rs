//! Values at the edge of a rule, where one changed character in the contract
//! would otherwise go unnoticed.
mod common;
use common::*;
use pledge_registry::*;
use soroban_sdk::{symbol_short, testutils::Ledger, BytesN, Symbol};

fn brazilian(w: &World, chave: &str) -> Evidence {
    Evidence::BrazilNfe(NfeClaim {
        chave: w.bytes(chave),
        buyer_ref: BytesN::from_array(&w.env, &[3; 32]),
        face: 100_000,
    })
}

#[test]
fn reads_every_month_of_an_ordinary_year_and_of_a_leap_year() {
    let w = World::new();
    let starts = |year: &str, first: u64, february: u64| {
        let days = [31, february, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        let mut start = first;
        for (i, length) in days.iter().enumerate() {
            let mut body = BODY.to_string();
            body.replace_range(2..6, &format!("{year}{:02}", i + 1));
            let d = w.reg.inspect(&w.seller, &brazilian(&w, &chave(&body)));
            assert_eq!(d.issued, start, "{year}-{:02}", i + 1);
            start += length * DAY;
        }
    };
    starts("24", 1_704_067_200, 29);
    starts("25", 1_735_689_600, 28);
}

/// Version 1 did not count Brazilian invoices. Closing one must not take
/// anything off the total of those that were counted since.
#[test]
fn an_invoice_that_was_never_counted_takes_nothing_off_the_total() {
    let w = World::new();
    let brl = symbol_short!("BRL");
    let financed = |number: &str| {
        let mut body = BODY.to_string();
        body.replace_range(25..34, number);
        let c = chave(&body);
        w.reg
            .bind(&w.seller, &Jurisdiction::Brazil, &w.hash_id(&c[6..20]));
        let key = w.reg.register(&w.seller, &brazilian(&w, &c), &0);
        w.reg.ask(&w.seller, &key, &w.terms(1));
        w.reg
            .pledge(&w.factor, &key, &UNIT, &w.usdc, &Level::IssuerSigned);
        key
    };
    let (old, new) = (financed("000000001"), financed("000000002"));
    assert_eq!(w.reg.exposure(&w.seller, &brl), 200_000);
    // As version 1 left it: financed, and without the mark.
    w.env.as_contract(&w.reg.address, || {
        let mark = (Symbol::new(&w.env, "Counted"), old.clone());
        assert!(w.env.storage().persistent().has(&mark));
        w.env.storage().persistent().remove(&mark);
    });
    w.reg.release(&w.factor, &old);
    assert_eq!(w.reg.exposure(&w.seller, &brl), 200_000);
    w.reg.release(&w.factor, &new);
    assert_eq!(w.reg.exposure(&w.seller, &brl), 100_000);
}

/// An invoice whose QR code was signed at `issued`, Indian time.
fn signed_at(w: &World, issued: &'static str) -> Evidence {
    w.qr(&Qr {
        issued,
        ..Qr::default()
    })
}

#[test]
fn reads_the_time_of_signing_to_the_second() {
    let w = World::new();
    // 10 December 2026, 00:00 in India, is 18:30 UTC on the day before.
    let midnight = NOW - 7 * DAY - 19_800;
    for (text, seconds) in [
        ("2026-12-10 00:00:00", 0),
        ("2026-12-10 00:00:07", 7),
        ("2026-12-10 23:59:59", DAY - 1),
    ] {
        let d = w.reg.inspect(&w.seller, &signed_at(&w, text));
        assert_eq!(d.issued, midnight + seconds, "{text}");
    }
    for text in [
        "2026-12-10 24:00:00",
        "2026-12-10 10:60:00",
        "2026-12-10 10:00:60",
        "2026-12-10 10:00:61",
    ] {
        assert_eq!(
            w.reg.try_inspect(&w.seller, &signed_at(&w, text)),
            Err(Ok(Error::BadDocument)),
            "{text}"
        );
    }
}

/// A key's period is one year either side of `NOW`, which is 05:30 in India.
#[test]
fn a_key_counts_from_its_first_second_to_its_last() {
    let w = World::new();
    w.env.ledger().with_mut(|l| l.timestamp = NOW + 400 * DAY);
    for (text, issued) in [
        ("2025-12-17 05:30:00", NOW - 365 * DAY),
        ("2027-12-17 05:30:00", NOW + 365 * DAY),
    ] {
        let d = w.reg.inspect(&w.seller, &signed_at(&w, text));
        assert_eq!(d.issued, issued, "{text}");
    }
    for text in ["2025-12-17 05:29:59", "2027-12-17 05:30:01"] {
        assert_eq!(
            w.reg.try_inspect(&w.seller, &signed_at(&w, text)),
            Err(Ok(Error::KeyExpired)),
            "{text}"
        );
    }
}
