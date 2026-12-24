//! The compiled passport and cover pool on the compiled register, with
//! measured costs. Needs `stellar contract build` first.
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use pledge_cover::{CoverPoolClient, Rules, State, MAX_OPEN};
use pledge_passport::{PassportClient, Subject};
use pledge_registry::Level;
use soroban_sdk::{testutils::Ledger, BytesN};

const BUILT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../target/wasm32v1-none/release/"
);
const OWED: i128 = 1_200 * UNIT;
/// More than any premium here.
const ANY: i128 = 1_000 * UNIT;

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
    let events = r.contract_events_size_bytes;
    assert!(events < 16_384, "{events}");
}

fn financed(w: &World, n: u32, days: u64, advance: i128) -> BytesN<32> {
    let now = w.env.ledger().timestamp();
    let qr = Qr {
        number: n,
        ..Qr::default()
    };
    let key = w.reg.register(&w.seller, &w.qr(&qr), &(now + days * DAY));
    let mut terms = w.terms(UNIT).unwrap();
    terms.expires = now + 7 * DAY;
    w.reg.ask(&w.seller, &key, &Some(terms));
    w.reg
        .pledge(&w.factor, &key, &advance, &w.usdc, &Level::Unverified);
    key
}

struct Built {
    w: World,
    p: PassportClient<'static>,
    c: CoverPoolClient<'static>,
}

/// The compiled contracts, and a pool with `money` from `w.other`.
fn pool(money: i128) -> Built {
    let w = World::with_wasm(&built("pledge_registry"));
    w.env.cost_estimate().budget().reset_unlimited();
    let p = w.env.register(
        built("pledge_passport").as_slice(),
        (&w.id, w.hash_id("URP"), 0u64),
    );
    let rules = Rules {
        registry: w.id.clone(),
        passport: p.clone(),
        asset: w.usdc.clone(),
        allow_test_keys: true,
        cover_bps: 9_000,
        min_advance_bps: 5_000,
        base_rate_bps: 300,
        min_rate_bps: 100,
        max_rate_bps: 1_500,
        on_time_credit_bps: 50,
        late_charge_bps: 400,
        closing: 7 * DAY,
        wait: 30 * DAY,
        claim_window: 60 * DAY,
        max_term_days: 120,
        max_reserve_bps: 10_000,
        max_party_bps: 10_000,
        max_party: money,
        unnamed_parties: 2,
        min_cover: UNIT,
    };
    let c = w.env.register(built("pledge_cover").as_slice(), (&rules,));
    let c = CoverPoolClient::new(&w.env, &c);
    c.deposit(&w.other, &money, &w.other, &0);
    let p = PassportClient::new(&w.env, &p);
    Built { w, p, c }
}

#[test]
#[ignore = "needs the compiled contracts"]
fn passport_and_cover_work_on_the_compiled_register() {
    let Built { w, p, c } = pool(10_000 * UNIT);
    cost(&w, "cover.deposit (first)");

    let paid = financed(&w, 1, 30, 800 * UNIT);
    p.observe(&paid);
    cost(&w, "passport.observe (first sight)");
    w.reg.pay(&w.buyer, &paid, &OWED, &w.usdc);
    p.observe(&paid);
    cost(&w, "passport.observe (paid by the due date)");
    let buyer = Subject::Buyer(w.reg.record(&paid).unwrap().buyer_ref);
    assert_eq!(p.history(&buyer).paid_by_due, 1);

    let key = financed(&w, 2, 60, 800 * UNIT);
    let q = c.quote(&key);
    assert_eq!(
        q.rate_bps, 250,
        "one invoice paid by its due date takes 50 off"
    );
    c.buy(&w.factor, &key, &q.premium);
    cost(&w, "cover.buy");
    w.env.ledger().with_mut(|l| l.timestamp += 91 * DAY);
    p.observe(&key);
    cost(&w, "passport.observe (overdue)");
    c.claim(&w.factor, &key);
    cost(&w, "cover.claim (takes the invoice over)");
    assert_eq!(c.cover(&key).unwrap().state, State::Claimed);
    assert_eq!(w.reg.owner_of(&key), Some(c.address.clone()));
    assert_eq!(p.history(&buyer).overdue, 1);
}

#[test]
#[ignore = "needs the compiled contracts"]
fn a_full_pool_stays_within_network_limits() {
    let Built { w, c, .. } = pool(42_000 * UNIT);
    let keys: Vec<_> = (1..=MAX_OPEN)
        .map(|n| {
            // The second half of the places is for larger cover.
            let advance = if n <= MAX_OPEN / 2 { 600 } else { 800 };
            let key = financed(&w, n, 60, advance * UNIT);
            c.buy(&w.factor, &key, &ANY);
            key
        })
        .collect();
    cost(&w, "cover.buy (64th open cover)");
    within_limits(&w);
    // Every one of them is overdue, so a redemption reads all 64 invoices.
    w.env.ledger().with_mut(|l| l.timestamp += 91 * DAY);
    let shares = c.balance(&w.other) / 10;
    c.redeem(&shares, &w.other, &w.other, &0);
    cost(&w, "cover.redeem (64 overdue covers)");
    within_limits(&w);
    c.claim(&w.factor, &keys[0]);
    cost(&w, "cover.claim (64 open covers)");
    within_limits(&w);
}
