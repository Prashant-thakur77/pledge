//! A key and signature made by `scripts/pq-sign.ts` work on the contract, so
//! the script can sign real authorisations. The fixture was made with
//! `PQ_SEED=01…01 node scripts/pq-sign.ts sign 2a…2a`; the seed is a test value.
mod common;
use common::*;
use pq_account::{Error, PqAccount};
use soroban_sdk::{BytesN, Env, IntoVal, Vec};

const FIXTURE: &str = include_str!("fixtures/noble.json");

fn field<const N: usize>(name: &str) -> [u8; N] {
    let json: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
    let hex = json[name].as_str().unwrap();
    let bytes: std::vec::Vec<u8> = (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect();
    bytes.try_into().unwrap()
}

#[test]
fn both_libraries_derive_the_same_key_from_a_seed() {
    let env = Env::default();
    let ours = Key::from_seed([1; 32]).public(&env);
    assert_eq!(ours.to_array(), field::<PUBLIC_KEY_LEN>("public_key"));
}

#[test]
fn a_signature_made_by_the_script_is_accepted() {
    let env = Env::default();
    let public_key = BytesN::from_array(&env, &field::<PUBLIC_KEY_LEN>("public_key"));
    let account = env.register(PqAccount, (public_key,));
    let payload: [u8; 32] = field("payload");
    let signature = BytesN::from_array(&env, &field::<SIGNATURE_LEN>("signature"));
    let check = |payload: [u8; 32]| {
        env.try_invoke_contract_check_auth::<Error>(
            &account,
            &BytesN::from_array(&env, &payload),
            signature.clone().into_val(&env),
            &Vec::new(&env),
        )
    };
    assert!(check(payload).is_ok());
    let mut other = payload;
    other[0] ^= 1;
    assert!(check(other).is_err());
}
