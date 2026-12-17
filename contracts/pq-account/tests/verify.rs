//! Only a good ML-DSA-44 signature by the stored key over the exact payload
//! authorises anything.
mod common;
use common::*;
use pq_account::{Error, PqAccount, PqAccountClient};
use soroban_sdk::{
    testutils::Ledger, xdr::ContractCostType, Address, BytesN, Env, IntoVal, Val, Vec,
};

struct World {
    env: Env,
    account: Address,
    key: Key,
}

impl World {
    fn new() -> Self {
        let env = Env::default();
        env.ledger().set_sequence_number(1000);
        let key = Key::from_seed([1; 32]);
        let account = env.register(PqAccount, (key.public(&env),));
        World { env, account, key }
    }

    fn check(&self, payload: [u8; 32], signature: BytesN<SIGNATURE_LEN>) -> bool {
        self.check_val(payload, signature.into_val(&self.env))
    }

    fn check_val(&self, payload: [u8; 32], signature: Val) -> bool {
        self.env
            .try_invoke_contract_check_auth::<Error>(
                &self.account,
                &BytesN::from_array(&self.env, &payload),
                signature,
                &Vec::new(&self.env),
            )
            .is_ok()
    }
}

const PAYLOAD: [u8; 32] = [42; 32];

#[test]
fn a_good_signature_authorises() {
    let w = World::new();
    assert!(w.check(PAYLOAD, w.key.sign(&w.env, &PAYLOAD)));
}

#[test]
fn a_tampered_signature_is_refused() {
    let w = World::new();
    let good = w.key.sign(&w.env, &PAYLOAD).to_array();
    for i in [0, 100, 1000, SIGNATURE_LEN - 1] {
        let mut bad = good;
        bad[i] ^= 1;
        assert!(!w.check(PAYLOAD, BytesN::from_array(&w.env, &bad)), "{i}");
    }
    assert!(!w.check(PAYLOAD, BytesN::from_array(&w.env, &[0; SIGNATURE_LEN])));
}

#[test]
fn a_signature_over_another_payload_is_refused() {
    let w = World::new();
    let mut other = PAYLOAD;
    other[31] ^= 1;
    assert!(!w.check(other, w.key.sign(&w.env, &PAYLOAD)));
}

#[test]
fn a_signature_by_another_key_is_refused() {
    let w = World::new();
    let stranger = Key::from_seed([2; 32]);
    assert!(!w.check(PAYLOAD, stranger.sign(&w.env, &PAYLOAD)));
}

#[test]
fn a_signature_of_the_wrong_shape_is_refused() {
    let w = World::new();
    let ed25519_sized = BytesN::from_array(&w.env, &[1; 64]);
    assert!(!w.check_val(PAYLOAD, ed25519_sized.into_val(&w.env)));
}

#[test]
fn the_key_can_be_rotated_only_with_the_current_key() {
    let w = World::new();
    let client = PqAccountClient::new(&w.env, &w.account);
    let new = Key::from_seed([3; 32]);
    let rotate = |by: &Key, nonce| {
        let args = (new.public(&w.env),).into_val(&w.env);
        w.env.set_auths(&[entry(
            &w.env, &w.account, &w.account, "rotate", args, nonce, by,
        )]);
        client.try_rotate(&new.public(&w.env)).is_ok()
    };
    assert!(!rotate(&new, 1));
    assert_eq!(client.public_key(), w.key.public(&w.env));
    assert!(rotate(&w.key, 2));
    assert_eq!(client.public_key(), new.public(&w.env));
    assert!(!w.check(PAYLOAD, w.key.sign(&w.env, &PAYLOAD)));
    assert!(w.check(PAYLOAD, new.sign(&w.env, &PAYLOAD)));
    w.env.mock_all_auths();
    assert_eq!(
        client.try_rotate(&new.public(&w.env)),
        Err(Ok(Error::SameKey))
    );
}

#[test]
fn the_same_seed_gives_the_same_key() {
    let env = Env::default();
    let (a, b) = (Key::from_seed([5; 32]), Key::from_seed([5; 32]));
    assert_eq!(a.public(&env), b.public(&env));
    assert_ne!(a.public(&env), Key::from_seed([6; 32]).public(&env));
}

/// What one check costs, run as native code. The verifier itself is host code,
/// so its share is the same as on the network.
#[test]
fn measure_one_check() {
    let w = World::new();
    let sig = w.key.sign(&w.env, &PAYLOAD);
    let mut budget = w.env.cost_estimate().budget();
    budget.reset_default();
    assert!(w.check(PAYLOAD, sig));
    let budget = w.env.cost_estimate().budget();
    let mut ml_dsa = 0;
    for t in [
        ContractCostType::MlDsa44DecodeVerifyingKey,
        ContractCostType::MlDsa44DecodeSignature,
        ContractCostType::VerifyMlDsa44Sig,
    ] {
        let cost = budget.tracker(t);
        println!("{t:?}: {} instructions", cost.cpu);
        ml_dsa += cost.cpu;
    }
    println!("ML-DSA-44 total: {ml_dsa} instructions");
    println!(
        "__check_auth, native: {} instructions",
        budget.cpu_instruction_cost()
    );
    assert!(ml_dsa > 0);
}
