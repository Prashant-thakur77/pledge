//! The compiled passport and cover pool on the compiled register, with
//! measured costs. Needs `stellar contract build` first.
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use pledge_cover::{CoverPoolClient, Rules, State};
use pledge_passport::{PassportClient, Subject};
use pledge_registry::Level;
use soroban_sdk::{testutils::Ledger, BytesN};

const BUILT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../target/wasm32v1-none/release/"
);
const POOL: i128 = 10_000 * UNIT;
const OWED: i128 = 1_200 * UNIT;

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

fn financed(w: &World, n: u32, days: u64) -> BytesN<32> {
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
        .pledge(&w.factor, &key, &(800 * UNIT), &w.usdc, &Level::Unverified);
    key
}

#[test]
#[ignore = "needs the compiled contracts"]
fn passport_and_cover_work_on_the_compiled_register() {
    let w = World::with_wasm(&built("pledge_registry"));
    w.env.cost_estimate().budget().reset_unlimited();
    let p = PassportClient::new(
        &w.env,
        &w.env
            .register(built("pledge_passport").as_slice(), (&w.id,)),
    );
    let rules = Rules {
        registry: w.id.clone(),
        passport: p.address.clone(),
        asset: w.usdc.clone(),
        cover_bps: 9_000,
        base_rate_bps: 300,
        min_rate_bps: 100,
        max_rate_bps: 1_500,
        on_time_credit_bps: 50,
        late_charge_bps: 400,
        wait: 30 * DAY,
        max_term_days: 120,
        max_reserve_bps: 5_000,
    };
    let c = CoverPoolClient::new(
        &w.env,
        &w.env.register(built("pledge_cover").as_slice(), (&rules,)),
    );
    c.deposit(&w.other, &POOL, &w.other);
    cost(&w, "cover.deposit (first)");

    let paid = financed(&w, 1, 30);
    p.observe(&paid);
    cost(&w, "passport.observe (first sight)");
    w.reg.pay(&w.buyer, &paid, &OWED, &w.usdc);
    p.observe(&paid);
    cost(&w, "passport.observe (paid by the due date)");
    let buyer = Subject::Buyer(w.reg.record(&paid).unwrap().buyer_ref);
    assert_eq!(p.history(&buyer).paid_by_due, 1);

    let key = financed(&w, 2, 60);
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
