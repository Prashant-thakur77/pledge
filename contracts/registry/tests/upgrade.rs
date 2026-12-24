//! The versions that testnet has run, upgraded through governance while
//! invoices are open. Needs the compiled contract: run `stellar contract build` first.
mod common;
#[path = "common/proofs.rs"]
mod proofs;
use common::{model::CHAVES, *};
use pledge_registry::*;
use soroban_sdk::{symbol_short, testutils::Ledger, BytesN};

const V1: &[u8] = include_bytes!("wasm/registry-v1.wasm");
const V2: &[u8] = include_bytes!("wasm/registry-v2.wasm");
const BUILT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../target/wasm32v1-none/release/pledge_registry.wasm"
);

#[test]
#[ignore = "needs the compiled contract"]
fn open_invoices_survive_the_upgrade_from_version_1() {
    let w = World::with_wasm(V1);
    w.env.cost_estimate().budget().reset_unlimited();
    let (usd, brl) = (symbol_short!("USD"), symbol_short!("BRL"));
    w.reg.bind(
        &w.seller,
        &Jurisdiction::Brazil,
        &w.hash_id("11111111000191"),
    );
    let brazilian = |code: &str| {
        let claim = NfeClaim {
            chave: w.bytes(code),
            buyer_ref: BytesN::from_array(&w.env, &[3; 32]),
            face: 150_000,
        };
        let key = w.reg.register(&w.seller, &Evidence::BrazilNfe(claim), &0);
        let ask = Ask {
            expires: NOW + 30 * DAY,
            ..w.terms(1).unwrap()
        };
        w.reg.ask(&w.seller, &key, &Some(ask));
        w.reg
            .pledge(&w.factor, &key, &UNIT, &w.usdc, &Level::IssuerSigned);
        key
    };

    // Before: one confirmed debt, one Brazilian invoice and one dispute.
    let confirmed = w.pledged();
    let old = brazilian(CHAVES[0]);
    let contested = w.ack(2, 7);
    w.reg.dispute(&w.buyer, &contested, &symbol_short!("FAKE"));
    assert_eq!(w.reg.version(), 1);
    assert_eq!(w.reg.exposure(&w.seller, &usd), 100_000);
    assert_eq!(w.reg.exposure(&w.seller, &brl), 0);
    let records = || [&confirmed, &old, &contested].map(|k| w.reg.record(k));
    let before = records();

    // Anyone can carry the proposal out, but not a second too early.
    let code = std::fs::read(BUILT).expect("run `stellar contract build` first");
    let hash = w.env.deployer().upload_contract_wasm(code.as_slice());
    let id = w.reg.propose(&Change::Upgrade(hash));
    w.env.ledger().set_timestamp(NOW + 2 * DAY - 1);
    assert_eq!(w.reg.try_execute(&id), Err(Ok(Error::TimelockActive)));
    w.env.ledger().set_timestamp(NOW + 2 * DAY);
    w.reg.execute(&id);
    assert_eq!(w.reg.version(), 3);
    assert_eq!(records(), before);
    assert_eq!(w.reg.config(), w.config);

    // Only invoices that were counted are subtracted when they close.
    let new = brazilian(CHAVES[1]);
    assert_eq!(w.reg.exposure(&w.seller, &brl), 150_000);
    w.reg.release(&w.factor, &old);
    assert_eq!(w.reg.exposure(&w.seller, &brl), 150_000);
    w.reg.release(&w.factor, &new);
    assert_eq!(w.reg.exposure(&w.seller, &brl), 0);
    w.reg.pay(&w.buyer, &confirmed, &(1000 * UNIT), &w.usdc);
    assert_eq!(w.reg.exposure(&w.seller, &usd), 0);

    // A dispute from before has no date, so it still waits for the arbiter.
    w.env.ledger().set_timestamp(NOW + 365 * DAY);
    assert_eq!(w.reg.try_lapse(&contested), Err(Ok(Error::TimelockActive)));
    w.reg.resolve(&contested, &false);
    assert!(w.reg.is_free(&contested));
}

#[test]
#[ignore = "needs the compiled contract"]
fn open_invoices_survive_the_upgrade_from_version_2() {
    let w = proofs::world(Some(V2));
    w.env.cost_estimate().budget().reset_unlimited();
    let usd = symbol_short!("USD");
    let shown = w.reg.register(&w.seller, &proofs::public(&w), &0);
    let ask = Ask {
        expires: NOW + 30 * DAY,
        ..w.terms(1).unwrap()
    };
    w.reg.ask(&w.seller, &shown, &Some(ask));
    let confirmed = w.pledged();
    let contested = w.ack(2, 7);
    w.reg.dispute(&w.buyer, &contested, &symbol_short!("FAKE"));
    assert_eq!(w.reg.version(), 2);
    let records = || [&shown, &confirmed, &contested].map(|k| w.reg.record(k));
    let before = records();

    let code = std::fs::read(BUILT).expect("run `stellar contract build` first");
    let hash = w.env.deployer().upload_contract_wasm(code.as_slice());
    let id = w.reg.propose(&Change::Upgrade(hash));
    w.env.ledger().set_timestamp(NOW + 2 * DAY);
    w.reg.execute(&id);
    assert_eq!(w.reg.version(), 3);
    assert_eq!(records(), before);
    assert_eq!(w.reg.config(), w.config);

    // What was registered openly cannot be registered again privately.
    let again = w
        .reg
        .try_register(&w.seller, &proofs::private(&w, "invoice"), &0);
    assert_eq!(again, Err(Ok(Error::AlreadyRegistered)));
    let new = w
        .reg
        .register(&w.seller, &proofs::private(&w, "recent"), &0);
    assert_eq!(w.reg.record(&new).unwrap().level, Level::GovSigned);

    // Open invoices go on: one is financed, one is paid, one dispute ends.
    w.reg
        .pledge(&w.factor, &shown, &UNIT, &w.usdc, &Level::GovSigned);
    w.reg.pay(&w.buyer, &confirmed, &(1000 * UNIT), &w.usdc);
    assert_eq!(w.reg.exposure(&w.seller, &usd), 0);
    w.reg.resolve(&contested, &false);
    assert!(w.reg.is_free(&contested));
}

fn new_code(w: &World) -> BytesN<32> {
    let code = std::fs::read(BUILT).expect("run `stellar contract build` first");
    w.env.deployer().upload_contract_wasm(code.as_slice())
}

/// The settings with another price age, to tell them from the old ones.
fn other_settings(w: &World) -> Config {
    Config {
        max_price_age: w.config.max_price_age + 1,
        ..w.config.clone()
    }
}

/// New settings wait first, then new code, and the code is carried out first.
#[test]
#[ignore = "needs the compiled contract"]
fn settings_that_waited_under_version_2_run_after_the_upgrade() {
    let w = World::with_wasm(V2);
    w.env.cost_estimate().budget().reset_unlimited();
    let waiting = w.reg.propose(&Change::SetConfig(other_settings(&w)));
    let late = w.reg.propose(&Change::SetConfig(w.config.clone()));
    let upgrade = w.reg.propose(&Change::Upgrade(new_code(&w)));
    w.env.ledger().set_timestamp(NOW + 2 * DAY);
    w.reg.execute(&upgrade);
    assert_eq!(w.reg.version(), 3);
    assert_eq!(w.reg.config(), w.config);

    w.reg.execute(&waiting);
    assert_eq!(w.reg.config(), other_settings(&w));
    w.env.ledger().set_timestamp(NOW + 16 * DAY + 1);
    assert_eq!(w.reg.try_execute(&late), Err(Ok(Error::Superseded)));
}

/// New settings are carried out under version 2, then the code.
#[test]
#[ignore = "needs the compiled contract"]
fn settings_that_ran_under_version_2_survive_the_upgrade() {
    let w = World::with_wasm(V2);
    w.env.cost_estimate().budget().reset_unlimited();
    let settings = w.reg.propose(&Change::SetConfig(other_settings(&w)));
    let upgrade = w.reg.propose(&Change::Upgrade(new_code(&w)));
    w.env.ledger().set_timestamp(NOW + 2 * DAY);
    w.reg.execute(&settings);
    w.reg.execute(&upgrade);
    assert_eq!(w.reg.version(), 3);
    assert_eq!(w.reg.config(), other_settings(&w));
    assert_eq!(w.reg.try_execute(&settings), Err(Ok(Error::NotFound)));
}
