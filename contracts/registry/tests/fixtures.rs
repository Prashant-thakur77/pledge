//! Checks the contract against `fixtures/keys.json`, which the TypeScript SDK
//! checks too. Both must derive byte-identical keys.
mod common;
use common::*;
use pledge_registry::*;
use serde_json::Value;
use soroban_sdk::{symbol_short, Address, BytesN};

const KEYS: &str = include_str!("../../../fixtures/keys.json");

fn bytes32(w: &World, v: &Value) -> BytesN<32> {
    let hex = v.as_str().unwrap();
    let b: Vec<u8> = (0..64)
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect();
    BytesN::from_array(&w.env, &b.try_into().unwrap())
}

#[test]
fn keys_match_the_sdk() {
    let mut w = World::new();
    let f: Value = serde_json::from_str(KEYS).unwrap();
    w.config.id_salt = bytes32(&w, &f["salt"]);
    let id = w.env.register(
        Registry,
        (&w.config, soroban_sdk::vec![&w.env, nic_key(&w)]),
    );
    w.reg = RegistryClient::new(&w.env, &id);

    let sample = Evidence::IndiaQr(w.bytes(NIC_SAMPLE.trim()));
    let d = w.reg.inspect(&w.seller, &sample);
    let want = &f["india"];
    assert_eq!(d.key, bytes32(&w, &want["key"]));
    assert_eq!(d.seller_ref, Some(bytes32(&w, &want["seller_ref"])));
    assert_eq!(d.buyer_ref, bytes32(&w, &want["buyer_ref"]));
    assert_eq!(d.face, want["face"].as_i64().unwrap() as i128);
    assert_eq!(d.issued, want["issued"].as_u64().unwrap());

    let brazil = f["brazil"].as_array().unwrap();
    assert_eq!(brazil.len(), 27);
    for case in brazil {
        let claim = NfeClaim {
            chave: w.bytes(case["chave"].as_str().unwrap()),
            buyer_ref: BytesN::from_array(&w.env, &[0; 32]),
            face: 1,
        };
        let d = w.reg.inspect(&w.seller, &Evidence::BrazilNfe(claim));
        assert_eq!(d.key, bytes32(&w, &case["key"]));
        assert_eq!(d.seller_ref, Some(bytes32(&w, &case["seller_ref"])));
    }

    for case in f["accounts"].as_array().unwrap() {
        let account = Address::from_str(&w.env, case["account"].as_str().unwrap());
        let reference = bytes32(&w, &case["reference"]);
        let claim = AckClaim {
            invoice_ref: reference.clone(),
            ..w.claim(0, 1)
        };
        let key = w.reg.ack(&account, &claim);
        assert_eq!(key, bytes32(&w, &case["ack_key"]));
        let record = w.reg.record(&key).unwrap();
        assert_eq!(record.buyer_ref, bytes32(&w, &case["account_ref"]));
        let claim = PlainClaim {
            commitment: reference.clone(),
            buyer_ref: reference,
            face: 1,
            currency: symbol_short!("USD"),
        };
        let d = w.reg.inspect(&account, &Evidence::Unverified(claim));
        assert_eq!(d.key, bytes32(&w, &case["unverified_key"]));
    }
}
