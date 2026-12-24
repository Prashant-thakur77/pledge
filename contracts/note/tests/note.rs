//! A note for one invoice, run against the real register.
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use pledge_kit::register::Status as NoteStatus;
use pledge_note::{Error, Note, NoteClient};
use pledge_registry::Status;
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, BytesN, Error as HostError, IntoVal, MuxedAddress, String, Symbol,
};

/// What the buyer owes on `World::pledged`: 1,000 USDC.
const OWED: i128 = 1_000 * UNIT;
const GRACE: u64 = 30 * DAY;
const DUE: u64 = NOW + 60 * DAY;

fn token_error(code: u32) -> HostError {
    HostError::from_contract_error(code)
}

/// A pledged invoice whose position now belongs to a note held by `holder`.
fn note_for(w: &World, holder: &Address) -> (BytesN<32>, NoteClient<'static>) {
    let key = w.pledged();
    let id = w.env.register(Note, (&w.id, &key, &w.usdc, &OWED, holder));
    w.reg.transfer_pledge(&w.factor, &key, &id);
    (key, NoteClient::new(&w.env, &id))
}

fn usdc(w: &World, who: &Address) -> i128 {
    w.balance(who)
}

#[test]
fn the_holder_gets_the_whole_supply_and_the_token_reads_like_any_other() {
    let w = World::new();
    let holder = Address::generate(&w.env);
    let (key, note) = note_for(&w, &holder);
    assert_eq!(note.balance(&holder), OWED);
    assert_eq!(note.decimals(), 7);
    assert_eq!(note.invoice(), key);
    assert_eq!(note.symbol(), String::from_str(&w.env, "PNOTE"));
    let hex: std::string::String = key.to_array()[..4]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    assert_eq!(
        note.name(),
        String::from_str(&w.env, &format!("Invoice note {hex}"))
    );
    assert_eq!(
        note.backing(),
        (0, OWED, NoteStatus::Pledged),
        "no cash yet, whole supply out"
    );
    assert_eq!(w.reg.owner_of(&key), Some(note.address.clone()));
}

#[test]
fn notes_move_like_a_standard_token() {
    let w = World::new();
    let (a, b, c) = (
        Address::generate(&w.env),
        Address::generate(&w.env),
        Address::generate(&w.env),
    );
    let (_, note) = note_for(&w, &a);
    note.transfer(&a, MuxedAddress::from(b.clone()), &(300 * UNIT));
    assert_eq!(note.balance(&a), 700 * UNIT);
    assert_eq!(note.balance(&b), 300 * UNIT);

    let until = w.env.ledger().sequence() + 100;
    note.approve(&b, &c, &(50 * UNIT), &until);
    assert_eq!(note.allowance(&b, &c), 50 * UNIT);
    note.transfer_from(&c, &b, &a, &(20 * UNIT));
    assert_eq!(note.allowance(&b, &c), 30 * UNIT);
    note.burn_from(&c, &b, &(10 * UNIT));
    assert_eq!(note.allowance(&b, &c), 20 * UNIT);
    note.burn(&a, &UNIT);
    assert_eq!(note.balance(&a), 719 * UNIT);
    assert_eq!(note.balance(&b), 270 * UNIT);
    assert_eq!(note.backing().1, OWED - 11 * UNIT);

    // Over the allowance, over the balance, negative, expired.
    assert_eq!(
        note.try_transfer_from(&c, &b, &a, &(21 * UNIT)),
        Err(Ok(token_error(102)))
    );
    assert_eq!(
        note.try_transfer(&b, MuxedAddress::from(a.clone()), &(271 * UNIT)),
        Err(Ok(token_error(101)))
    );
    assert_eq!(
        note.try_transfer(&b, MuxedAddress::from(a.clone()), &-1),
        Err(Ok(token_error(100)))
    );
    assert_eq!(
        note.try_approve(&b, &c, &1, &(w.env.ledger().sequence() - 1)),
        Err(Ok(token_error(103)))
    );
    w.env.ledger().with_mut(|l| l.sequence_number = until + 1);
    assert_eq!(note.allowance(&b, &c), 0);
    assert_eq!(
        note.try_transfer_from(&c, &b, &a, &1),
        Err(Ok(token_error(102)))
    );
}

#[test]
fn transfers_need_the_senders_signature() {
    let w = World::new();
    let (a, b) = (Address::generate(&w.env), Address::generate(&w.env));
    let (_, note) = note_for(&w, &a);
    note.transfer(&a, MuxedAddress::from(b.clone()), &UNIT);
    let auths = w.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, a);
}

#[test]
fn nothing_can_be_redeemed_while_the_invoice_is_open() {
    let w = World::new();
    let holder = Address::generate(&w.env);
    let (key, note) = note_for(&w, &holder);
    assert_eq!(
        note.try_redeem(&holder, &UNIT),
        Err(Ok(Error::NotRedeemable))
    );
    w.reg.pay(&w.buyer, &key, &(400 * UNIT), &w.usdc);
    assert_eq!(w.reg.record(&key).unwrap().status, Status::PartiallyPaid);
    assert_eq!(usdc(&w, &note.address), 400 * UNIT);
    assert_eq!(
        note.try_redeem(&holder, &UNIT),
        Err(Ok(Error::NotRedeemable))
    );
    // Thirty days after the due date is still inside the grace period.
    w.env.ledger().with_mut(|l| l.timestamp = DUE + GRACE);
    assert_eq!(
        note.try_redeem(&holder, &UNIT),
        Err(Ok(Error::NotRedeemable))
    );
}

#[test]
fn a_paid_invoice_redeems_in_full() {
    let w = World::new();
    let holder = Address::generate(&w.env);
    let (key, note) = note_for(&w, &holder);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    assert_eq!(note.backing(), (OWED, OWED, NoteStatus::Paid));
    assert_eq!(note.redeem(&holder, &(250 * UNIT)), 250 * UNIT);
    assert_eq!(usdc(&w, &holder), 250 * UNIT);
    assert_eq!(note.balance(&holder), 750 * UNIT);
    assert_eq!(note.backing(), (750 * UNIT, 750 * UNIT, NoteStatus::Paid));
    assert_eq!(note.redeem(&holder, &(750 * UNIT)), 750 * UNIT);
    assert_eq!(note.backing(), (0, 0, NoteStatus::Paid));
}

#[test]
fn redeem_needs_the_holders_signature_and_enough_notes() {
    let w = World::new();
    let (holder, thief) = (Address::generate(&w.env), Address::generate(&w.env));
    let (key, note) = note_for(&w, &holder);
    w.reg.pay(&w.buyer, &key, &OWED, &w.usdc);
    assert_eq!(note.try_redeem(&holder, &0), Err(Ok(Error::BadAmount)));
    assert_eq!(note.try_redeem(&holder, &-5), Err(Ok(Error::BadAmount)));
    assert_eq!(
        note.try_redeem(&thief, &UNIT),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(
        note.try_redeem(&holder, &(OWED + 1)),
        Err(Ok(Error::InsufficientBalance))
    );
    note.redeem(&holder, &UNIT);
    let auths = w.env.auths();
    assert_eq!(auths[0].0, holder);
    assert_eq!(
        auths[0].1.function,
        soroban_sdk::testutils::AuthorizedFunction::Contract((
            note.address.clone(),
            Symbol::new(&w.env, "redeem"),
            (holder.clone(), UNIT).into_val(&w.env),
        ))
    );
}

#[test]
fn a_defaulted_invoice_redeems_what_came_in_after_the_grace_period() {
    let w = World::new();
    let holder = Address::generate(&w.env);
    let (key, note) = note_for(&w, &holder);
    w.reg.pay(&w.buyer, &key, &(400 * UNIT), &w.usdc);
    w.env.ledger().with_mut(|l| l.timestamp = DUE + GRACE + 1);
    // 40% came in, so each note is worth 0.4 USDC.
    assert_eq!(note.redeem(&holder, &(100 * UNIT)), 40 * UNIT);
    assert_eq!(note.balance(&holder), 900 * UNIT);
    // A late payment raises the value of the notes still out.
    w.reg.pay(&w.buyer, &key, &(600 * UNIT), &w.usdc);
    assert_eq!(note.redeem(&holder, &(900 * UNIT)), 960 * UNIT);
}

#[test]
fn notes_are_never_burned_for_nothing() {
    let w = World::new();
    let holder = Address::generate(&w.env);
    let (key, note) = note_for(&w, &holder);
    w.env.ledger().with_mut(|l| l.timestamp = DUE + GRACE + 1);
    // Nothing came in, so there is nothing to give a note up for.
    assert_eq!(
        note.try_redeem(&holder, &UNIT),
        Err(Ok(Error::NothingToPay))
    );
    // With part of the money in, the last note stays for the rest of it.
    w.reg.pay(&w.buyer, &key, &(400 * UNIT), &w.usdc);
    assert_eq!(
        note.try_redeem(&holder, &OWED),
        Err(Ok(Error::NotRedeemable))
    );
    let most = note.redeem(&holder, &(OWED - 1));
    w.reg.pay(&w.buyer, &key, &(600 * UNIT), &w.usdc);
    assert_eq!(most + note.redeem(&holder, &1), OWED);
}

#[test]
fn an_upheld_dispute_lets_holders_take_what_was_paid() {
    let w = World::new();
    let holder = Address::generate(&w.env);
    let (key, note) = note_for(&w, &holder);
    w.reg.pay(&w.buyer, &key, &(100 * UNIT), &w.usdc);
    w.reg
        .dispute(&w.buyer, &key, &Symbol::new(&w.env, "not_delivered"));
    assert_eq!(
        note.try_redeem(&holder, &UNIT),
        Err(Ok(Error::NotRedeemable))
    );
    w.reg.resolve(&key, &true);
    assert_eq!(note.backing().2, NoteStatus::Cancelled);
    assert_eq!(note.redeem(&holder, &OWED), 100 * UNIT);
}

/// Splits the supply among holders, lets `cash` come in and the buyer win a
/// dispute over the rest, then redeems in the given order. Returns each
/// holder's payout, by holder.
fn redeem_in_order(shares: &[i128], cash: i128, order: &[usize]) -> Vec<i128> {
    let w = World::new();
    w.env.cost_estimate().budget().reset_unlimited();
    let holders: Vec<Address> = shares.iter().map(|_| Address::generate(&w.env)).collect();
    let first = &holders[0];
    let (key, note) = note_for(&w, first);
    for (h, s) in holders.iter().zip(shares).skip(1) {
        note.transfer(first, MuxedAddress::from(h.clone()), s);
    }
    // The rest of the supply stays with the first holder.
    w.reg.pay(&w.buyer, &key, &cash, &w.usdc);
    if cash < OWED {
        w.reg
            .dispute(&w.buyer, &key, &Symbol::new(&w.env, "not_delivered"));
        w.reg.resolve(&key, &true);
    }
    let mut out = vec![0; holders.len()];
    for &i in order {
        let held = note.balance(&holders[i]);
        out[i] = match note.try_redeem(&holders[i], &held) {
            Ok(paid) => paid.unwrap(),
            Err(e) => {
                assert_eq!(e, Ok(Error::NothingToPay));
                0
            }
        };
    }
    let left = usdc(&w, &note.address);
    assert!(left < holders.len() as i128, "{left} left behind");
    assert_eq!(out.iter().sum::<i128>() + left, cash);
    out
}

#[test]
fn every_holder_gets_the_same_share_in_any_order() {
    // Holders of 3, 2 and 5 parts of an odd supply.
    let shares = [0, 1_999_999_999, 3_333_333_333];
    let cash = 370 * UNIT + 7;
    let orders = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
    ];
    let first = redeem_in_order(&shares, cash, &orders[0]);
    let held: Vec<i128> = {
        let rest: i128 = shares[1..].iter().sum();
        vec![OWED - rest, shares[1], shares[2]]
    };
    for order in orders {
        let got = redeem_in_order(&shares, cash, &order);
        for (i, g) in got.iter().enumerate() {
            let fair = held[i] * cash / OWED;
            // Rounding moves at most one smallest unit per holder.
            assert!((g - fair).abs() <= 3, "holder {i} got {g}, fair {fair}");
            assert!((g - first[i]).abs() <= 3);
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(24))]
    #[test]
    fn order_never_changes_a_share_by_more_than_rounding(
        parts in prop::collection::vec(1i128..=OWED / 4, 2..4),
        cash in 1i128..=OWED,
        reverse in any::<bool>(),
    ) {
        let mut shares = vec![0];
        shares.extend(parts);
        let rest: i128 = shares[1..].iter().sum();
        let held: Vec<i128> = shares.iter().enumerate()
            .map(|(i, s)| if i == 0 { OWED - rest } else { *s })
            .collect();
        let mut order: Vec<usize> = (0..shares.len()).collect();
        if reverse { order.reverse(); }
        let got = redeem_in_order(&shares, cash, &order);
        for (i, g) in got.iter().enumerate() {
            let fair = held[i] * cash / OWED;
            prop_assert!((g - fair).abs() <= held.len() as i128);
        }
    }
}

#[test]
fn a_note_without_supply_cannot_be_made() {
    let w = World::new();
    let key = w.pledged();
    let holder = Address::generate(&w.env);
    let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        w.env
            .register(Note, (&w.id, &key, &w.usdc, &0i128, &holder))
    }));
    assert!(made.is_err());
}
