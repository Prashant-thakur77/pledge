mod common;
use common::*;
use pledge_registry::*;
use soroban_sdk::{symbol_short, testutils::Address as _, vec, Address, Bytes};

#[test]
fn accepts_the_published_government_sample() {
    let w = World::new();
    let id = w
        .env
        .register(Registry, (&w.config, vec![&w.env, nic_key(&w)]));
    let reg = RegistryClient::new(&w.env, &id);
    let evidence = Evidence::IndiaQr(w.bytes(NIC_SAMPLE.trim()));
    let d = reg.inspect(&w.seller, &evidence);
    assert_eq!(d.level, Level::GovSigned);
    assert_eq!(d.face, 200);
    assert_eq!(d.currency, symbol_short!("INR"));
    assert_eq!(d.issued, 1_752_477_240);
    assert!(!d.test_key);

    // Holding the QR code is not enough: the issuer must be bound to the caller.
    assert_eq!(
        reg.try_register(&w.seller, &evidence, &0),
        Err(Ok(Error::SellerNotBound))
    );
    reg.bind(&w.seller, &Jurisdiction::India, &d.seller_ref.unwrap());
    let key = reg.register(&w.seller, &evidence, &0);
    assert_eq!(key, d.key);
    assert!(reg.is_free(&key));
    assert_eq!(
        reg.try_register(&w.seller, &evidence, &0),
        Err(Ok(Error::AlreadyRegistered))
    );
}

#[test]
fn records_what_was_signed() {
    let w = World::new();
    let key = w
        .reg
        .register(&w.seller, &w.qr(&Qr::default()), &(NOW + DAY));
    let r = w.reg.record(&key).unwrap();
    assert_eq!((r.level, r.face), (Level::GovSigned, 10_000_000));
    assert_eq!(r.buyer_ref, w.hash_id(BUYER_ID));
    assert_eq!(
        (r.status, r.owner, r.due),
        (Status::Registered, None, NOW + DAY)
    );
    assert!(r.test_key);
}

#[test]
fn nobody_can_register_anothers_invoice() {
    let w = World::new();
    let stranger = Address::generate(&w.env);
    assert_eq!(
        w.reg.try_register(&stranger, &w.qr(&Qr::default()), &0),
        Err(Ok(Error::SellerNotBound))
    );
}

#[test]
fn one_changed_byte_breaks_the_signature() {
    let w = World::new();
    let token = Qr::default().sign();
    let dots: Vec<_> = token.match_indices('.').map(|(i, _)| i).collect();
    for i in [
        dots[0] + 1,
        dots[0] + 200,
        dots[1] - 1,
        dots[1] + 1,
        dots[1] + 100,
    ] {
        let mut t = token.clone().into_bytes();
        t[i] = if t[i] == b'A' { b'B' } else { b'A' };
        let e = Evidence::IndiaQr(Bytes::from_slice(&w.env, &t));
        assert_eq!(
            w.reg.try_inspect(&w.seller, &e),
            Err(Ok(Error::BadGovSignature)),
            "byte {i}"
        );
    }
}

#[test]
fn rejects_documents_by_rule() {
    let w = World::new();
    let base = Qr::default();
    let header = |h: &str| h.to_string();
    let cases = [
        (
            Qr {
                header: header(r#"{"alg":"none","kid":"TEST-KEY-1"}"#),
                ..base.clone()
            },
            Error::BadDocument,
        ),
        (
            Qr {
                header: header(r#"{"alg":"HS256","kid":"TEST-KEY-1"}"#),
                ..base.clone()
            },
            Error::BadDocument,
        ),
        (
            Qr {
                header: header(r#"{"alg":"RS256"}"#),
                ..base.clone()
            },
            Error::BadDocument,
        ),
        (
            Qr {
                header: header(r#"{"alg":"RS256","kid":"OTHER"}"#),
                ..base.clone()
            },
            Error::UnknownKid,
        ),
        (
            Qr {
                issuer: "NIC",
                ..base.clone()
            },
            Error::BadGovSignature,
        ),
        (
            Qr {
                kind: "CRN",
                ..base.clone()
            },
            Error::Unsupported,
        ),
        (
            Qr {
                seller: "URP",
                ..base.clone()
            },
            Error::Unsupported,
        ),
        (
            Qr {
                issued: "2025-12-01 10:00:00",
                ..base.clone()
            },
            Error::KeyExpired,
        ),
        (
            Qr {
                issued: "2028-01-01 10:00:00",
                ..base.clone()
            },
            Error::KeyExpired,
        ),
        (
            Qr {
                issued: "2026-12-16 06:00:00",
                ..base.clone()
            },
            Error::InCancelWindow,
        ),
        (
            Qr {
                issued: "2026-12-16T06:00:00",
                ..base.clone()
            },
            Error::BadDocument,
        ),
        (
            Qr {
                total: "1e9".into(),
                ..base.clone()
            },
            Error::BadDocument,
        ),
        (
            Qr {
                total: "10.005".into(),
                ..base.clone()
            },
            Error::BadDocument,
        ),
        (
            Qr {
                total: "-5".into(),
                ..base.clone()
            },
            Error::BadDocument,
        ),
    ];
    for (qr, want) in cases {
        assert_eq!(
            w.reg.try_inspect(&w.seller, &w.qr(&qr)),
            Err(Ok(want)),
            "{}",
            qr.document()
        );
    }
    let zero = w.qr(&Qr {
        total: "0".into(),
        ..base
    });
    assert_eq!(
        w.reg.try_register(&w.seller, &zero, &0),
        Err(Ok(Error::BadAmount))
    );
}

#[test]
fn rejects_signed_but_ambiguous_documents() {
    let w = World::new();
    let qr = Qr::default();
    let doc = qr.document();
    for bad in [
        doc.replace(r#""ItemCnt":1"#, r#""TotInvVal":9"#),
        doc.replace(r#""ItemCnt":1"#, r#""ItemCnt":{"TotInvVal":9}"#),
        doc.replace(&qr.irn(), &qr.irn().to_uppercase()),
        doc.replace(&qr.irn(), "abc"),
        doc.replace(r#""Irn""#, r#""Irm""#),
    ] {
        let e = Evidence::IndiaQr(w.bytes(&qr.sign_document(&bad)));
        assert_eq!(
            w.reg.try_inspect(&w.seller, &e),
            Err(Ok(Error::BadDocument)),
            "{bad}"
        );
    }
    let oversized = w.bytes(&"A".repeat(2000));
    for bad in [oversized, w.bytes("a.b"), w.bytes("")] {
        assert_eq!(
            w.reg.try_inspect(&w.seller, &Evidence::IndiaQr(bad)),
            Err(Ok(Error::BadDocument))
        );
    }
}

#[test]
fn the_cancellation_window_ends_after_a_day() {
    use soroban_sdk::testutils::Ledger;
    let w = World::new();
    // 16 December 10:00 in India is 04:30 UTC.
    let e = w.qr(&Qr {
        issued: "2026-12-16 10:00:00",
        ..Default::default()
    });
    let opens = NOW - DAY + 16_200 + DAY;
    w.env.ledger().set_timestamp(opens - 1);
    assert_eq!(
        w.reg.try_register(&w.seller, &e, &0),
        Err(Ok(Error::InCancelWindow))
    );
    w.env.ledger().set_timestamp(opens);
    w.reg.register(&w.seller, &e, &0);
}

#[test]
fn revoking_a_key_stops_new_registrations_only() {
    let w = World::new();
    let key = w.reg.register(&w.seller, &w.qr(&Qr::default()), &0);
    w.reg.revoke_key(&w.bytes(TEST_KID));
    let next = w.qr(&Qr {
        number: 2,
        ..Default::default()
    });
    assert_eq!(
        w.reg.try_register(&w.seller, &next, &0),
        Err(Ok(Error::UnknownKid))
    );
    assert!(w.reg.is_free(&key));
}

/// The portal writes "URP" for every buyer without an Indian tax number, which
/// is every foreign buyer. They must not all share one reference.
#[test]
fn foreign_buyers_are_not_all_the_same_buyer() {
    let w = World::new();
    let export = |number| Qr {
        buyer: "URP",
        number,
        ..Qr::default()
    };
    let refs = [1, 2].map(|n| w.reg.inspect(&w.seller, &w.qr(&export(n))).buyer_ref);
    assert_ne!(refs[0], refs[1]);
    // Anyone with the document can work the reference out, and anyone without
    // it can see that it names nobody.
    let mut expected: [u8; 32] = w
        .hash_id(&std::format!("URP:{}", export(1).irn()))
        .to_array();
    expected[..8].fill(0);
    assert_eq!(refs[0].to_array(), expected);

    // Nobody can become the buyer of every export invoice.
    w.reg
        .bind(&w.buyer, &Jurisdiction::India, &w.hash_id("URP"));
    let key = w.reg.register(&w.seller, &w.qr(&export(3)), &0);
    assert_eq!(
        w.reg.try_dispute(&w.buyer, &key, &symbol_short!("FAKE")),
        Err(Ok(Error::NotBuyer))
    );

    // A buyer with a tax number keeps one reference across invoices.
    for number in [4, 5] {
        let known = w.qr(&Qr {
            number,
            ..Qr::default()
        });
        let d = w.reg.inspect(&w.seller, &known);
        assert_eq!(d.buyer_ref, w.hash_id(BUYER_ID));
    }
}
