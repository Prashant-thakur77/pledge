//! A buyer whose account is signed with ML-DSA-44 confirms an invoice in the
//! real register. Both contracts run as compiled wasm, so the costs printed are
//! close to what the network charges. Needs `stellar contract build` first.
mod common;
use common::*;
use pledge_registry::{AckClaim, Config, Level, RegistryClient};
use soroban_sdk::{
    map, symbol_short,
    testutils::{Address as _, Ledger},
    xdr::ContractCostType,
    Address, BytesN, Env, IntoVal, Vec,
};

const DAY: u64 = 86_400;
const NOW: u64 = 1_800_000_000;
const WASM: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../target/wasm32v1-none/release/"
);

fn wasm(name: &str) -> std::vec::Vec<u8> {
    std::fs::read(format!("{WASM}{name}.wasm")).expect("run `stellar contract build` first")
}

struct World {
    env: Env,
    reg: RegistryClient<'static>,
    buyer: Address,
    key: Key,
    seller: Address,
}

impl World {
    fn new() -> Self {
        let env = Env::default();
        env.ledger().with_mut(|l| {
            l.timestamp = NOW;
            l.sequence_number = 1000;
        });
        let config = Config {
            steward: Address::generate(&env),
            binder: Address::generate(&env),
            arbiter: Address::generate(&env),
            mock_binder: true,
            id_salt: BytesN::from_array(&env, &[7; 32]),
            feeds: map![&env],
            tokens: map![&env],
            advance_bps: 8_000,
            max_price_age: 900,
            max_deviation_bps: 500,
            price_rounds: 3,
            timelock: 2 * DAY,
        };
        let no_keys: Vec<pledge_registry::GovKey> = Vec::new(&env);
        let reg = env.register(wasm("pledge_registry").as_slice(), (config, no_keys));
        let key = Key::from_seed([1; 32]);
        let buyer = env.register(wasm("pq_account").as_slice(), (key.public(&env),));
        World {
            reg: RegistryClient::new(&env, &reg),
            seller: Address::generate(&env),
            env,
            buyer,
            key,
        }
    }

    fn claim(&self, face: i128) -> AckClaim {
        AckClaim {
            seller: self.seller.clone(),
            invoice_ref: BytesN::from_array(&self.env, &[3; 32]),
            face,
            currency: symbol_short!("USD"),
            due: NOW + 60 * DAY,
        }
    }

    /// The buyer's signed approval of `ack` for `claim`.
    fn approve(&self, claim: &AckClaim, by: &Key, nonce: i64) {
        let args = (self.buyer.clone(), claim.clone()).into_val(&self.env);
        let e = entry(
            &self.env,
            &self.buyer,
            &self.reg.address,
            "ack",
            args,
            nonce,
            by,
        );
        self.env.set_auths(&[e]);
    }
}

#[test]
#[ignore = "needs the compiled contracts"]
fn a_post_quantum_buyer_confirms_an_invoice() {
    let w = World::new();
    let claim = w.claim(150_000);
    w.approve(&claim, &w.key, 1);
    w.env.cost_estimate().budget().reset_default();
    let key = w.reg.ack(&w.buyer, &claim);

    let budget = w.env.cost_estimate().budget();
    let verify = budget.tracker(ContractCostType::VerifyMlDsa44Sig).cpu
        + budget
            .tracker(ContractCostType::MlDsa44DecodeVerifyingKey)
            .cpu
        + budget.tracker(ContractCostType::MlDsa44DecodeSignature).cpu;
    println!("ML-DSA-44 verify inside __check_auth: {verify} instructions");
    println!(
        "whole ack transaction, wasm: {} instructions, {} bytes of memory",
        budget.cpu_instruction_cost(),
        budget.memory_bytes_cost()
    );
    let r = w.reg.record(&key).unwrap();
    assert_eq!(r.level, Level::BuyerAcked);
    assert_eq!(r.face, 150_000);
    assert_eq!(r.seller, w.seller);
    assert!(w.reg.is_free(&key));
}

#[test]
#[ignore = "needs the compiled contracts"]
fn a_confirmation_signed_by_another_key_is_refused() {
    let w = World::new();
    let claim = w.claim(150_000);
    w.approve(&claim, &Key::from_seed([2; 32]), 1);
    assert!(w.reg.try_ack(&w.buyer, &claim).is_err());
}

#[test]
#[ignore = "needs the compiled contracts"]
fn a_signature_cannot_be_moved_to_another_claim() {
    let w = World::new();
    w.approve(&w.claim(150_000), &w.key, 1);
    assert!(w.reg.try_ack(&w.buyer, &w.claim(1)).is_err());
}

#[test]
#[ignore = "needs the compiled contracts"]
fn measure_one_check_as_wasm() {
    let w = World::new();
    let payload = BytesN::from_array(&w.env, &[42; 32]);
    let signature = w.key.sign(&w.env, &payload.to_array());
    w.env.cost_estimate().budget().reset_default();
    let checked = w.env.try_invoke_contract_check_auth::<pq_account::Error>(
        &w.buyer,
        &payload,
        signature.into_val(&w.env),
        &Vec::new(&w.env),
    );
    assert!(checked.is_ok());
    let budget = w.env.cost_estimate().budget();
    println!(
        "__check_auth, wasm: {} instructions, {} bytes of memory",
        budget.cpu_instruction_cost(),
        budget.memory_bytes_cost()
    );
}
