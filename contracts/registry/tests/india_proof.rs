//! Private registration: `fixtures/proofs.json` holds proofs about the signed
//! QR code of one synthetic invoice, and about the published sample.
mod common;
#[path = "common/proofs.rs"]
mod proofs;
use common::*;
use pledge_registry::*;
use proofs::*;
use soroban_sdk::{symbol_short, testutils::Ledger, Bytes, BytesN};

#[test]
fn a_proof_gives_what_the_qr_code_gives() {
    let w = world(None);
    let shown = w.reg.inspect(&w.seller, &public(&w));
    let proven = w.reg.inspect(&w.seller, &private(&w, "invoice"));
    // Only the buyer's reference differs, and the hash of what was submitted.
    // Its zeros say that nobody can look this buyer up.
    let blinded: [u8; 32] = claim(&w, "invoice").buyer_ref.to_array();
    let recorded: [u8; 32] = proven.buyer_ref.to_array();
    assert_eq!(
        (&recorded[..8], &recorded[8..]),
        (&[0; 8][..], &blinded[8..])
    );
    assert_ne!(proven.evidence, shown.evidence);
    assert_eq!(
        Derived {
            buyer_ref: shown.buyer_ref.clone(),
            evidence: shown.evidence.clone(),
            ..proven
        },
        shown
    );
    assert_eq!((shown.face, shown.test_key), (10_000_050, true));
}

#[test]
fn accepts_a_proof_about_the_published_government_sample() {
    let w = world(None);
    let d = w.reg.inspect(&w.seller, &private(&w, "published"));
    let shown = w
        .reg
        .inspect(&w.seller, &Evidence::IndiaQr(w.bytes(NIC_SAMPLE.trim())));
    assert_eq!(
        (d.level, d.face, d.test_key),
        (Level::GovSigned, 200, false)
    );
    assert_eq!((d.key, d.seller_ref), (shown.key, shown.seller_ref));
}

#[test]
fn a_private_invoice_is_offered_financed_and_paid() {
    let w = world(None);
    let key = w
        .reg
        .register(&w.seller, &private(&w, "invoice"), &(NOW + 30 * DAY));
    let r = w.reg.record(&key).unwrap();
    assert_ne!(r.buyer_ref, w.hash_id(BUYER_ID));

    // The buyer's account is linked to its tax number, not to a blinded one.
    w.reg
        .bind(&w.buyer, &Jurisdiction::India, &w.hash_id(BUYER_ID));
    assert_eq!(
        w.reg.try_dispute(&w.buyer, &key, &symbol_short!("FAKE")),
        Err(Ok(Error::NotBuyer))
    );

    w.reg.ask(&w.seller, &key, &w.terms(UNIT));
    w.reg
        .pledge(&w.factor, &key, &UNIT, &w.usdc, &Level::GovSigned);
    assert_eq!(
        w.reg
            .try_pledge(&w.other, &key, &UNIT, &w.usdc, &Level::GovSigned),
        Err(Ok(Error::AlreadyPledged))
    );
    let owed = w.reg.record(&key).unwrap().face;
    assert_eq!(owed, 10_000_050);
    w.reg.pay(&w.buyer, &key, &(2_000 * UNIT), &w.usdc);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::Paid);
}

#[test]
fn an_invoice_is_registered_once_shown_or_proven() {
    let refused = Err(Ok(Error::AlreadyRegistered));
    for (first, second) in [
        ("shown", "proven"),
        ("proven", "shown"),
        ("proven", "proven again"),
    ] {
        let w = world(None);
        let evidence = |how| match how {
            "shown" => public(&w),
            "proven" => private(&w, "invoice"),
            // Another blind makes another proof, but not another invoice.
            _ => private(&w, "other_blind"),
        };
        w.reg.register(&w.seller, &evidence(first), &0);
        let again = w.reg.try_register(&w.seller, &evidence(second), &0);
        assert_eq!(again, refused, "{first}, then {second}");
    }
}

#[test]
fn a_changed_proof_is_refused() {
    let w = world(None);
    let good = claim(&w, "invoice");
    let len = good.proof.len();
    let with = |proof: Bytes| {
        let e = Evidence::IndiaProof(ProofClaim {
            proof,
            ..good.clone()
        });
        w.reg.try_inspect(&w.seller, &e)
    };
    // One bit in every kilobyte, and in the last byte.
    for at in (31..len).step_by(1_024).chain([len - 1]) {
        let mut proof = good.proof.clone();
        proof.set(at, proof.get(at).unwrap() ^ 1);
        assert_eq!(with(proof), Err(Ok(Error::BadProof)), "byte {at}");
    }
    let mut longer = good.proof.clone();
    longer.extend_from_array(&[0; 32]);
    for proof in [
        Bytes::new(&w.env),
        good.proof.slice(..len - 32),
        good.proof.slice(..len - 1),
        Bytes::from_slice(&w.env, &std::vec![0; len as usize]),
        Bytes::from_slice(&w.env, &std::vec![0xff; len as usize]),
        claim(&w, "other_blind").proof,
        longer,
    ] {
        assert_eq!(with(proof), Err(Ok(Error::BadProof)));
    }
    assert!(with(good.proof.clone()).is_ok());
}

#[test]
fn no_broken_proof_stops_the_contract() {
    let w = world(None);
    w.env.cost_estimate().budget().reset_unlimited();
    let good = claim(&w, "invoice");
    let bytes: Vec<u8> = good.proof.iter().collect();
    // The orders of the curve's two fields, where numbers start to repeat.
    const BASE: &str = "30644e72e131a029b85045b68181585d97816a916871ca8d3c208c16d87cfd47";
    const SCALAR: &str = "30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001";
    let edges = [[0; 32], [0xff; 32], word(BASE), word(SCALAR), {
        let mut one = [0; 32];
        one[31] = 1;
        one
    }];
    for at in 0..bytes.len() / 32 {
        for (i, edge) in edges.iter().enumerate() {
            let mut proof = bytes.clone();
            if proof[32 * at..][..32] == edge[..] {
                continue;
            }
            proof[32 * at..][..32].copy_from_slice(edge);
            let e = Evidence::IndiaProof(ProofClaim {
                proof: Bytes::from_slice(&w.env, &proof),
                ..good.clone()
            });
            assert_eq!(
                w.reg.try_inspect(&w.seller, &e),
                Err(Ok(Error::BadProof)),
                "word {at}, value {i}"
            );
        }
    }
}

fn word(hex: &str) -> [u8; 32] {
    core::array::from_fn(|i| u8::from_str_radix(&hex[2 * i..][..2], 16).unwrap())
}

#[test]
fn every_shown_value_is_part_of_the_proof() {
    let w = world(None);
    let good = claim(&w, "invoice");
    let other = BytesN::from_array(&w.env, &[1; 32]);
    let cases = [
        ProofClaim {
            key: other.clone(),
            ..good.clone()
        },
        ProofClaim {
            seller_ref: other.clone(),
            ..good.clone()
        },
        ProofClaim {
            buyer_ref: other,
            ..good.clone()
        },
        // More money, the same money in other words, and another day.
        ProofClaim {
            total: w.bytes("900000.5"),
            ..good.clone()
        },
        ProofClaim {
            total: w.bytes("100000.50"),
            ..good.clone()
        },
        ProofClaim {
            issued: w.bytes("2026-12-09 10:00:00"),
            ..good.clone()
        },
        // A key that the register trusts, but not the one that signed.
        ProofClaim {
            kid: nic_key(&w).kid,
            issued: w.bytes("2026-01-10 10:00:00"),
            ..good.clone()
        },
    ];
    for (i, c) in cases.into_iter().enumerate() {
        assert_eq!(
            w.reg.try_inspect(&w.seller, &Evidence::IndiaProof(c)),
            Err(Ok(Error::BadProof)),
            "case {i}"
        );
    }
}

#[test]
fn the_registers_own_rules_still_hold() {
    let w = world(None);
    let good = claim(&w, "invoice");
    let mut zero = Bytes::from_array(&w.env, &[0]);
    zero.append(&good.total);
    let cases = [
        (
            ProofClaim {
                kid: w.bytes("OTHER"),
                ..good.clone()
            },
            Error::UnknownKid,
        ),
        (
            ProofClaim {
                total: zero,
                ..good.clone()
            },
            Error::BadDocument,
        ),
        (
            ProofClaim {
                total: Bytes::new(&w.env),
                ..good.clone()
            },
            Error::BadDocument,
        ),
        (
            ProofClaim {
                total: w.bytes("000000000000000100000"),
                ..good.clone()
            },
            Error::BadDocument,
        ),
        (
            ProofClaim {
                issued: w.bytes("2026-12-10 10:00:00Z"),
                ..good.clone()
            },
            Error::BadDocument,
        ),
        (
            ProofClaim {
                issued: w.bytes("2020-12-10 10:00:00"),
                ..good.clone()
            },
            Error::KeyExpired,
        ),
    ];
    for (i, (c, want)) in cases.into_iter().enumerate() {
        assert_eq!(
            w.reg.try_inspect(&w.seller, &Evidence::IndiaProof(c)),
            Err(Ok(want)),
            "case {i}"
        );
    }

    // Signed half a day ago, so the portal could still cancel it.
    let recent = private(&w, "recent");
    assert_eq!(
        w.reg.try_register(&w.seller, &recent, &0),
        Err(Ok(Error::InCancelWindow))
    );
    w.env.ledger().set_timestamp(NOW + DAY);
    w.reg.register(&w.seller, &recent, &0);

    w.reg.revoke_key(&good.kid);
    assert_eq!(
        w.reg
            .try_register(&w.seller, &Evidence::IndiaProof(good), &0),
        Err(Ok(Error::UnknownKid))
    );
}

#[test]
fn only_the_seller_on_the_invoice_can_use_the_proof() {
    let w = world(None);
    let refused = Err(Ok(Error::SellerNotBound));
    // Someone who copies the proof out of a transaction.
    let copied = w.reg.try_register(&w.other, &private(&w, "invoice"), &0);
    assert_eq!(copied, refused);
    // A company hashed with another salt is linked to nobody.
    let salted = w
        .reg
        .try_register(&w.seller, &private(&w, "other_salt"), &0);
    assert_eq!(salted, refused);
}

#[test]
#[ignore = "needs the compiled contract"]
fn fits_in_a_transaction_as_compiled() {
    let code = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../target/wasm32v1-none/release/pledge_registry.wasm"
    ))
    .expect("run `stellar contract build` first");
    let w = world(Some(&code));
    let mut used = std::vec![];
    for evidence in [public(&w), private(&w, "published"), private(&w, "invoice")] {
        w.reg.inspect(&w.seller, &evidence);
        used.push(w.env.cost_estimate().resources().instructions);
    }
    w.reg.register(&w.seller, &private(&w, "invoice"), &0);
    used.push(w.env.cost_estimate().resources().instructions);
    println!("instructions: shown, proven sample, proven, registered: {used:?}");
    // The network allows 400 million in one transaction.
    assert!(used.iter().all(|n| *n < 280_000_000));
}
