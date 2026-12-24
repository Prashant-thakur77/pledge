//! The compiled vault on the compiled register, with measured costs. Needs
//! `stellar contract build` first.
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use pledge_registry::Ask;
use pledge_vault::{Policy, VaultClient, MAX_POSITIONS};
use soroban_sdk::{testutils::Ledger, BytesN};

const BUILT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../target/wasm32v1-none/release/"
);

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

/// What one transaction may use on testnet and mainnet.
fn within_limits(w: &World) {
    let r = w.env.cost_estimate().resources();
    assert!(r.instructions < 400_000_000, "{}", r.instructions);
    assert!(r.mem_bytes < 41_943_040, "{}", r.mem_bytes);
    let entries = r.memory_read_entries + r.disk_read_entries + r.write_entries;
    assert!(entries < 400, "{entries}");
}

fn setup() -> (World, VaultClient<'static>) {
    let w = World::with_wasm(&built("pledge_registry"));
    w.env.cost_estimate().budget().reset_unlimited();
    let policy = Policy {
        registry: w.id.clone(),
        asset: w.usdc.clone(),
        min_advance: UNIT,
        min_advance_bps: 5_000,
        max_advance_bps: 8_000,
        max_seller_bps: 10_000,
        max_seller: 1_000_000 * UNIT,
        max_term_days: 120,
        allow_test_keys: true,
    };
    let id = w.env.register(built("pledge_vault").as_slice(), (&policy,));
    let v = VaultClient::new(&w.env, &id);
    (w, v)
}

/// An invoice for 1,200 dollars offered to the vault, due in 60 days.
fn offered(w: &World, v: &VaultClient, n: u32, advance: i128) -> BytesN<32> {
    let qr = Qr {
        number: n,
        ..Qr::default()
    };
    let key = w.reg.register(&w.seller, &w.qr(&qr), &(NOW + 60 * DAY));
    let ask = Ask {
        min_advance: advance,
        financier: Some(v.address.clone()),
        ..w.terms(1).unwrap()
    };
    w.reg.ask(&w.seller, &key, &Some(ask));
    key
}

#[test]
#[ignore = "needs the compiled contracts"]
fn the_vault_works_on_the_compiled_register() {
    const POOL: i128 = 100_000 * UNIT;
    let (w, v) = setup();
    v.deposit(&w.other, &POOL, &w.other, &0);
    cost(&w, "vault.deposit (first)");
    v.deposit(&w.factor, &POOL, &w.factor, &0);
    cost(&w, "vault.deposit");

    let key = offered(&w, &v, 1, 960 * UNIT);
    assert_eq!(v.finance(&key), 960 * UNIT);
    cost(&w, "vault.finance (government-signed, no open positions)");
    assert_eq!(w.reg.owner_of(&key), Some(v.address.clone()));

    let shares = v.balance(&w.other) / 2;
    v.redeem(&shares, &w.other, &w.other, &0);
    cost(&w, "vault.redeem (one open position)");

    w.reg.pay(&w.buyer, &key, &(1_200 * UNIT), &w.usdc);
    v.settle(&key);
    cost(&w, "vault.settle");
    assert!(v.total_assets() > 2 * POOL - POOL / 2);
}

#[test]
#[ignore = "needs the compiled contracts"]
fn a_full_vault_stays_within_network_limits() {
    let (w, v) = setup();
    v.deposit(&w.other, &(60_000 * UNIT), &w.other, &0);
    for n in 1..=MAX_POSITIONS {
        // The second half of the places is for larger advances.
        let advance = if n <= MAX_POSITIONS / 2 { 600 } else { 960 };
        v.finance(&offered(&w, &v, n, advance * UNIT));
    }
    cost(&w, "vault.finance (64th position)");
    within_limits(&w);
    assert_eq!(v.positions().len(), MAX_POSITIONS);

    v.total_assets();
    cost(&w, "vault.total_assets (64 positions)");
    within_limits(&w);
    let shares = v.balance(&w.other) / 20;
    v.redeem(&shares, &w.other, &w.other, &0);
    cost(&w, "vault.redeem (64 positions)");
    within_limits(&w);
    v.deposit(&w.factor, &(10 * UNIT), &w.factor, &0);
    cost(&w, "vault.deposit (64 positions)");
    within_limits(&w);
    let first = v.positions().get_unchecked(0).key;
    w.env.ledger().with_mut(|l| l.timestamp += 91 * DAY);
    v.settle(&first);
    cost(&w, "vault.settle (writes one of 64 off)");
    within_limits(&w);
}
