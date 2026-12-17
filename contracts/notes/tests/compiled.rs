//! The compiled contracts end to end, with their measured costs. Needs
//! `stellar contract build` first.
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use pledge_note::NoteClient;
use pledge_notes::NotesClient;
use soroban_sdk::{testutils::Address as _, Address, MuxedAddress};

const BUILT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../target/wasm32v1-none/release/"
);
const OWED: i128 = 1_000 * UNIT;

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

#[test]
#[ignore = "needs the compiled contracts"]
fn the_note_in_the_tests_is_the_built_note() {
    let fixture: &[u8] = include_bytes!("wasm/pledge_note.wasm");
    assert!(
        fixture == built("pledge_note").as_slice(),
        "copy target/wasm32v1-none/release/pledge_note.wasm to contracts/notes/tests/wasm/"
    );
}

#[test]
#[ignore = "needs the compiled contracts"]
fn notes_work_on_the_compiled_register() {
    let w = World::with_wasm(&built("pledge_registry"));
    w.env.cost_estimate().budget().reset_unlimited();
    let hash = w
        .env
        .deployer()
        .upload_contract_wasm(built("pledge_note").as_slice());
    let id = w
        .env
        .register(built("pledge_notes").as_slice(), (&w.id, &hash));
    let notes = NotesClient::new(&w.env, &id);
    let key = w.pledged();

    let note = NoteClient::new(&w.env, &notes.issue(&w.factor, &key));
    cost(&w, "notes.issue");
    assert_eq!(w.reg.owner_of(&key), Some(note.address.clone()));

    let investor = Address::generate(&w.env);
    note.transfer(
        &w.factor,
        MuxedAddress::from(investor.clone()),
        &(400 * UNIT),
    );
    cost(&w, "note.transfer");

    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    cost(&w, "register.pay to a note");
    assert_eq!(note.redeem(&investor, &(400 * UNIT)), 400 * UNIT);
    cost(&w, "note.redeem");
    assert_eq!(note.redeem(&w.factor, &(600 * UNIT)), 600 * UNIT);
    assert_eq!(note.backing().1, 0);
}
