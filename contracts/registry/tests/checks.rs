//! `fixtures/checks.json` holds e-invoices that are right or wrong in one way
//! each. The SDK checks them in a browser, without asking the contract, so both
//! have to give the same answers. `packages/sdk/test/check.test.ts` is the other
//! half.
mod common;
use common::*;
use pledge_registry::*;
use serde_json::Value;
use soroban_sdk::{testutils::Ledger, vec, BytesN};

const CASES: &str = include_str!("../../../fixtures/checks.json");

#[test]
fn the_contract_gives_the_answers_of_the_sdk() {
    let w = World::new();
    let f: Value = serde_json::from_str(CASES).unwrap();
    let text = |v: &Value| w.bytes(v.as_str().unwrap());
    let key = &f["key"];
    let hex = key["modulus"].as_str().unwrap();
    let modulus: Vec<u8> = (0..512)
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect();
    let gov = GovKey {
        kid: text(&key["kid"]),
        issuer: text(&key["issuer"]),
        modulus: BytesN::from_array(&w.env, &modulus.try_into().unwrap()),
        not_before: key["not_before"].as_u64().unwrap(),
        not_after: key["not_after"].as_u64().unwrap(),
        test: false,
    };
    let id = w.env.register(Registry, (&w.config, vec![&w.env, gov]));
    let reg = RegistryClient::new(&w.env, &id);
    w.env.ledger().set_timestamp(f["now"].as_u64().unwrap());

    let cases = f["cases"].as_array().unwrap();
    assert!(cases.len() > 40);
    for case in cases {
        w.env.cost_estimate().budget().reset_unlimited();
        let answer = reg.try_inspect(&w.seller, &Evidence::IndiaQr(text(&case["token"])));
        let code = match answer {
            Ok(_) => 0,
            Err(Ok(e)) => e as u64,
            Err(Err(e)) => panic!("{}: {e:?}", case["name"]),
        };
        assert_eq!(code, case["code"].as_u64().unwrap(), "{}", case["name"]);
    }
}
