//! The token that notes, vault shares and cover shares have in common, at the
//! edge of each rule. A note is the plainest contract that carries it.
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use pledge_kit::token::TokenError;
use pledge_note::{Note, NoteClient};
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _, Temporary as _},
        Address as _, Ledger,
    },
    Address, Error as HostError,
};

const OWED: i128 = 1_000 * UNIT;
/// A day in ledgers of five seconds.
const LEDGERS: u32 = 17_280;

/// A world late enough to tell a ledger number from a number of ledgers.
fn world() -> (World, NoteClient<'static>, Address, Address) {
    let w = World::new();
    w.env.ledger().with_mut(|l| {
        l.sequence_number = 5_000;
        l.min_persistent_entry_ttl = 100;
        l.min_temp_entry_ttl = 16;
    });
    let (holder, spender) = (Address::generate(&w.env), Address::generate(&w.env));
    let key = w.pledged();
    let id = w.env.register(Note, (&w.id, &key, &w.usdc, &OWED, &holder));
    let note = NoteClient::new(&w.env, &id);
    (w, note, holder, spender)
}

fn pass(w: &World, ledgers: u32) {
    w.env.ledger().with_mut(|l| l.sequence_number += ledgers);
}

fn refused(e: TokenError) -> HostError {
    HostError::from_contract_error(e as u32)
}

#[test]
fn nothing_is_an_amount_anyone_may_move() {
    let (_, note, holder, spender) = world();
    note.transfer(&holder, &spender, &0);
    // Nobody approved anything, and nothing is taken.
    note.transfer_from(&spender, &holder, &spender, &0);
    assert_eq!((note.balance(&holder), note.balance(&spender)), (OWED, 0));
    assert_eq!(
        note.try_transfer_from(&spender, &holder, &spender, &1),
        Err(Ok(refused(TokenError::InsufficientAllowance)))
    );
    assert_eq!(
        note.try_transfer(&holder, &spender, &-1),
        Err(Ok(refused(TokenError::NegativeAmount)))
    );
}

#[test]
fn an_allowance_lasts_through_its_last_ledger_and_no_longer() {
    let (w, note, holder, spender) = world();
    let now = w.env.ledger().sequence();
    note.approve(&holder, &spender, &50, &(now + 5));
    pass(&w, 5);
    assert_eq!(note.allowance(&holder, &spender), 50);
    note.transfer_from(&spender, &holder, &spender, &20);
    // The ledger still keeps the entry here, but the time for it is over.
    pass(&w, 1);
    assert_eq!(note.allowance(&holder, &spender), 0);
    assert_eq!(
        note.try_transfer_from(&spender, &holder, &spender, &1),
        Err(Ok(refused(TokenError::InsufficientAllowance)))
    );
    assert_eq!(note.balance(&spender), 20);
}

#[test]
fn an_approval_may_end_this_ledger_but_not_before_it() {
    let (w, note, holder, spender) = world();
    let now = w.env.ledger().sequence();
    assert_eq!(
        note.try_approve(&holder, &spender, &50, &(now - 1)),
        Err(Ok(refused(TokenError::BadExpiration)))
    );
    note.approve(&holder, &spender, &50, &now);
    assert_eq!(note.allowance(&holder, &spender), 50);
    // Taking an approval back needs no date.
    note.approve(&holder, &spender, &0, &0);
    assert_eq!(note.allowance(&holder, &spender), 0);
}

#[test]
fn a_long_allowance_is_kept_for_as_long_as_it_was_given() {
    let (w, note, holder, spender) = world();
    let now = w.env.ledger().sequence();
    note.approve(&holder, &spender, &50, &(now + 30_000));
    let left = w.env.as_contract(&note.address, || {
        w.env.storage().temporary().get_ttl(&(
            w.symbol("Allowance"),
            holder.clone(),
            spender.clone(),
        ))
    });
    assert_eq!(left, 30_000);
    pass(&w, 30_000);
    assert_eq!(note.allowance(&holder, &spender), 50);
}

/// The ledger drops what nobody pays to keep. Each use keeps a balance, and
/// the contract itself, for another 30 days, at most once a day.
#[test]
fn each_use_keeps_a_balance_and_the_contract_for_30_days() {
    let (w, note, holder, spender) = world();
    let left = || {
        w.env.as_contract(&note.address, || {
            let s = w.env.storage();
            (
                s.persistent()
                    .get_ttl(&(w.symbol("Balance"), holder.clone())),
                s.instance().get_ttl(),
            )
        })
    };
    note.transfer(&holder, &spender, &1);
    assert_eq!(left(), (30 * LEDGERS, 30 * LEDGERS));
    pass(&w, LEDGERS);
    note.transfer(&holder, &spender, &1);
    assert_eq!(left(), (30 * LEDGERS, 30 * LEDGERS));
    pass(&w, LEDGERS - 1);
    note.transfer(&holder, &spender, &1);
    assert_eq!(left(), (29 * LEDGERS + 1, 29 * LEDGERS + 1));
}
