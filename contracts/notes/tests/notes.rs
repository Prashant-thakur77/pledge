//! Issuing notes for financed invoices, against the real register and the
//! compiled note contract.
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use pledge_note::NoteClient;
use pledge_notes::{Error, Notes, NotesClient};
use pledge_registry::Status;
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, Events as _, Ledger},
    Address, BytesN, IntoVal, MuxedAddress, Symbol,
};

/// The note contract as built. `stellar contract build` writes it to
/// `target/wasm32v1-none/release/pledge_note.wasm`; copy it here after
/// changing the note.
pub const NOTE_WASM: &[u8] = include_bytes!("wasm/pledge_note.wasm");
const OWED: i128 = 1_000 * UNIT;

fn factory(w: &World) -> NotesClient<'static> {
    let hash = w.env.deployer().upload_contract_wasm(NOTE_WASM);
    let id = w.env.register(Notes, (&w.id, &hash));
    NotesClient::new(&w.env, &id)
}

#[test]
fn issuing_hands_the_invoice_to_a_new_note() {
    let w = World::new();
    let notes = factory(&w);
    let key = w.pledged();
    let expected = notes.note_address(&key);
    let id = notes.issue(&w.factor, &key);
    let events = w
        .env
        .events()
        .all()
        .filter_by_contract(&notes.address)
        .events()
        .to_vec();
    assert_eq!(events.len(), 1);
    assert_eq!(id, expected, "the address follows from the key");
    assert_eq!(notes.note_of(&key), Some(id.clone()));
    assert_eq!(w.reg.owner_of(&key), Some(id.clone()));

    let note = NoteClient::new(&w.env, &id);
    assert_eq!(note.invoice(), key);
    assert_eq!(note.balance(&w.factor), OWED);
    assert_eq!(note.decimals(), 7);
}

#[test]
fn the_owner_signs_one_tree_that_covers_the_hand_over() {
    let w = World::new();
    let notes = factory(&w);
    let key = w.pledged();
    let note = notes.note_address(&key);
    notes.issue(&w.factor, &key);
    let auths = w.env.auths();
    assert_eq!(auths.len(), 1);
    let (who, call) = &auths[0];
    assert_eq!(who, &w.factor);
    assert_eq!(
        call.function,
        AuthorizedFunction::Contract((
            notes.address.clone(),
            Symbol::new(&w.env, "issue"),
            (w.factor.clone(), key.clone()).into_val(&w.env),
        ))
    );
    let inner = &call.sub_invocations;
    assert_eq!(inner.len(), 1);
    assert_eq!(
        inner[0].function,
        AuthorizedFunction::Contract((
            w.id.clone(),
            Symbol::new(&w.env, "transfer_pledge"),
            (w.factor.clone(), key, note).into_val(&w.env),
        ))
    );
}

#[test]
fn notes_cover_only_what_is_still_owed() {
    let w = World::new();
    let notes = factory(&w);
    let key = w.pledged();
    w.reg.pay(&w.buyer, &key, &(300 * UNIT), &w.usdc);
    let before = w.balance(&w.factor);
    let note = NoteClient::new(&w.env, &notes.issue(&w.factor, &key));
    assert_eq!(note.balance(&w.factor), 700 * UNIT);
    assert_eq!(note.backing().1, 700 * UNIT);
    // What was paid before stays with the financier.
    assert_eq!(w.balance(&w.factor), before);
}

#[test]
fn holders_who_bought_notes_are_repaid_through_the_register() {
    let w = World::new();
    let notes = factory(&w);
    let key = w.pledged();
    let note = NoteClient::new(&w.env, &notes.issue(&w.factor, &key));
    let investor = Address::generate(&w.env);
    // The financier sells 40% of the position.
    note.transfer(
        &w.factor,
        MuxedAddress::from(investor.clone()),
        &(400 * UNIT),
    );
    let before = w.balance(&w.factor);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::Paid);
    assert_eq!(w.balance(&note.address), OWED);
    assert_eq!(note.redeem(&investor, &(400 * UNIT)), 400 * UNIT);
    assert_eq!(note.redeem(&w.factor, &(600 * UNIT)), 600 * UNIT);
    assert_eq!(w.balance(&investor), 400 * UNIT);
    assert_eq!(w.balance(&w.factor), before + 600 * UNIT);
}

#[test]
fn only_the_owner_of_an_open_financed_invoice_can_issue() {
    let w = World::new();
    let notes = factory(&w);
    let key = w.pledged();
    assert_eq!(notes.try_issue(&w.other, &key), Err(Ok(Error::NotOwner)));

    let offered = w.ack(2, 50_000);
    assert_eq!(
        notes.try_issue(&w.factor, &offered),
        Err(Ok(Error::NotOpen))
    );
    let unknown = BytesN::from_array(&w.env, &[9; 32]);
    assert_eq!(
        notes.try_issue(&w.factor, &unknown),
        Err(Ok(Error::NotFound))
    );

    w.reg.dispute(&w.buyer, &key, &Symbol::new(&w.env, "late"));
    assert_eq!(notes.try_issue(&w.factor, &key), Err(Ok(Error::NotOpen)));
    w.reg.resolve(&key, &false);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    assert_eq!(notes.try_issue(&w.factor, &key), Err(Ok(Error::NotOpen)));
    assert_eq!(notes.note_of(&key), None);
}

#[test]
fn an_invoice_gets_one_note_ever() {
    let w = World::new();
    let notes = factory(&w);
    let key = w.pledged();
    let note = notes.issue(&w.factor, &key);
    assert_eq!(
        notes.try_issue(&w.factor, &key),
        Err(Ok(Error::AlreadyIssued))
    );
    // The note now owns the invoice, so its old owner cannot issue elsewhere
    // either: a second factory finds the owner changed.
    let other = factory(&w);
    assert_eq!(other.try_issue(&w.factor, &key), Err(Ok(Error::NotOwner)));
    assert_eq!(w.reg.owner_of(&key), Some(note));
}

#[test]
fn a_refused_issue_leaves_nothing_behind() {
    let w = World::new();
    let notes = factory(&w);
    let key = w.pledged();
    assert!(notes.try_issue(&w.other, &key).is_err());
    assert_eq!(w.reg.owner_of(&key), Some(w.factor.clone()));
    assert_eq!(notes.note_of(&key), None);
    // And the real owner can still issue.
    notes.issue(&w.factor, &key);
}

#[test]
fn notes_redeem_after_a_default() {
    let w = World::new();
    let notes = factory(&w);
    let key = w.pledged();
    let note = NoteClient::new(&w.env, &notes.issue(&w.factor, &key));
    w.reg.pay(&w.buyer, &key, &(250 * UNIT), &w.usdc);
    assert!(note.try_redeem(&w.factor, &UNIT).is_err());
    let due = w.reg.record(&key).unwrap().due;
    w.env
        .ledger()
        .with_mut(|l| l.timestamp = due + pledge_note::GRACE + 1);
    // The buyer may still pay the rest, so the last note stays out.
    assert!(note.try_redeem(&w.factor, &OWED).is_err());
    assert_eq!(note.redeem(&w.factor, &(OWED / 2)), 125 * UNIT);
}
