//! The compiled contract on the compiled register, with its measured cost.
//! Needs `stellar contract build` first. The exchange is the test double.
mod amm;
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use amm::TestAmm;
use common::*;
use pledge_local_pay::LocalPayClient;
use pledge_registry::Status;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    vec, Address, IntoVal,
};

const BUILT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../target/wasm32v1-none/release/"
);

fn built(name: &str) -> Vec<u8> {
    std::fs::read(format!("{BUILT}{name}.wasm")).expect("run `stellar contract build` first")
}

#[test]
#[ignore = "needs the compiled contracts"]
fn local_pay_works_on_the_compiled_register() {
    let w = World::with_wasm(&built("pledge_registry"));
    let local = w
        .env
        .register_stellar_asset_contract_v2(Address::generate(&w.env))
        .address();
    let amm = w.env.register(TestAmm, ());
    StellarAssetClient::new(&w.env, &local).mint(&amm, &(500_000 * UNIT));
    StellarAssetClient::new(&w.env, &w.usdc).mint(&amm, &(100_000 * UNIT));
    let payer = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &local).mint(&payer, &(10_000 * UNIT));
    let id = w
        .env
        .register(built("pledge_local_pay").as_slice(), (&w.id, &amm));
    let pay = LocalPayClient::new(&w.env, &id);
    let key = w.pledged();
    let path = vec![&w.env, local.clone(), w.usdc.clone()];
    let max_in = 6_000 * UNIT;
    let deadline = NOW + 600;
    w.env.mock_auths(&[MockAuth {
        address: &payer,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "pay_local",
            args: (payer.clone(), key.clone(), path.clone(), max_in, deadline).into_val(&w.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &local,
                fn_name: "transfer",
                args: (payer.clone(), id.clone(), max_in).into_val(&w.env),
                sub_invokes: &[],
            }],
        },
    }]);
    w.env.cost_estimate().budget().reset_unlimited();
    let (spent, paid) = pay.pay_local(&payer, &key, &path, &max_in, &deadline);
    let r = w.env.cost_estimate().resources();
    println!(
        "COST local_pay.pay_local: instructions={} memory_bytes={} entries_read={} entries_written={}",
        r.instructions, r.mem_bytes, r.memory_read_entries, r.write_entries
    );
    assert!(spent < max_in);
    assert_eq!(paid, 1_000 * UNIT);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::Paid);
}
