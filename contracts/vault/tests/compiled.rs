//! The compiled vault on the compiled register, with measured costs. Needs
//! `stellar contract build` first.
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use pledge_registry::Ask;
use pledge_vault::{Policy, VaultClient, MAX_POSITIONS};
use soroban_sdk::{Address, BytesN};

const BUILT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../target/wasm32v1-none/release/"
);
const POOL: i128 = 100_000 * UNIT;

fn built(name: &str) -> Vec<u8> {
    std::fs::read(format!("{BUILT}{name}.wasm")).expect("run `stellar contract build` first")
}

fn cost(w: &World, what: &str) {
    let r = w.env.cost_estimate().resources();
    let fee = w.env.cost_estimate().fee();
    println!(
        "COST {what}: instructions={} memory_bytes={} entries_read={} entries_written={} fee_stroops={}",
        r.instructions, r.mem_bytes, r.memory_read_entries, r.write_entries, fee.total
    );
}

fn setup(min_level: u32) -> (World, VaultClient<'static>) {
    let w = World::with_wasm(&built("pledge_registry"));
    w.env.cost_estimate().budget().reset_unlimited();
    let policy = Policy {
        registry: w.id.clone(),
        asset: w.usdc.clone(),
        min_level,
        min_advance: UNIT,
        max_advance_bps: 8_000,
        max_seller_bps: 10_000,
        max_term_days: 120,
        allow_test_keys: true,
    };
    let id = w.env.register(built("pledge_vault").as_slice(), (&policy,));
    let v = VaultClient::new(&w.env, &id);
    (w, v)
}

fn offer(w: &World, key: &BytesN<32>, vault: &Address, advance: i128) {
    let ask = Ask {
        min_advance: advance,
        financier: Some(vault.clone()),
        ..w.terms(1).unwrap()
    };
    w.reg.ask(&w.seller, key, &Some(ask));
}

#[test]
#[ignore = "needs the compiled contracts"]
fn the_vault_works_on_the_compiled_register() {
    let (w, v) = setup(3);
    v.deposit(&w.other, &POOL, &w.other);
    cost(&w, "vault.deposit (first)");
    v.deposit(&w.factor, &POOL, &w.factor);
    cost(&w, "vault.deposit");

    let key = w
        .reg
        .register(&w.seller, &w.qr(&Qr::default()), &(NOW + 60 * DAY));
    offer(&w, &key, &v.address, 960 * UNIT);
    assert_eq!(v.finance(&key), 960 * UNIT);
    cost(&w, "vault.finance (government-signed, no open positions)");
    assert_eq!(w.reg.owner_of(&key), Some(v.address.clone()));

    let shares = v.balance(&w.other) / 2;
    v.redeem(&shares, &w.other, &w.other);
    cost(&w, "vault.redeem (one open position)");

    w.reg.pay(&w.buyer, &key, &(1_200 * UNIT), &w.usdc);
    v.settle(&key);
    cost(&w, "vault.settle");
    assert!(v.total_assets() > 2 * POOL - POOL / 2);
}

#[test]
#[ignore = "needs the compiled contracts"]
fn a_full_vault_stays_within_network_limits() {
    let (w, v) = setup(1);
    v.deposit(&w.other, &POOL, &w.other);
    for n in 0..MAX_POSITIONS as u8 - 1 {
        let key = w.ack(n, 1_000);
        offer(&w, &key, &v.address, UNIT);
        v.finance(&key);
    }
    let key = w.ack(200, 1_000);
    offer(&w, &key, &v.address, UNIT);
    v.finance(&key);
    cost(&w, "vault.finance (64th position)");
    assert_eq!(v.positions().len(), MAX_POSITIONS);

    v.total_assets();
    cost(&w, "vault.total_assets (64 positions)");
    let shares = v.balance(&w.other) / 2;
    v.redeem(&shares, &w.other, &w.other);
    cost(&w, "vault.redeem (64 positions)");
    v.deposit(&w.factor, &UNIT, &w.factor);
    cost(&w, "vault.deposit (64 positions)");
}
