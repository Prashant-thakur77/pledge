//! Replays the pattern described in the First Brands indictment: one invoice,
//! sold at an inflated amount, then sold again three days later. The amounts are
//! those reported by the press; the parties are stand-ins.
mod common;
use common::*;
use pledge_registry::*;
use soroban_sdk::{testutils::Ledger, Address};

const REAL: i128 = 897_624;
const FIRST_SALE: i128 = 1_782_626;
const SECOND_SALE: i128 = 46_373_492;

#[test]
fn the_invoice_is_financed_once_at_its_real_amount() {
    let w = World::new();
    let key = w.ack(1, REAL);
    w.reg.ask(&w.seller, &key, &w.terms(1));
    // Cents to USDC, at the 80% a financier would advance on the claimed amount.
    let advance_on = |claimed: i128| claimed * UNIT / 100 * 8 / 10;
    let pledge = |who: &Address, claimed: i128| {
        w.reg
            .try_pledge(who, &key, &advance_on(claimed), &w.usdc, &Level::BuyerAcked)
    };
    assert_eq!(
        pledge(&w.factor, FIRST_SALE),
        Err(Ok(Error::AmountExceedsSigned))
    );
    assert!(pledge(&w.factor, REAL).is_ok());
    w.env.ledger().set_timestamp(NOW + 3 * DAY);
    assert_eq!(
        pledge(&w.other, SECOND_SALE),
        Err(Ok(Error::AlreadyPledged))
    );
    assert_eq!(w.balance(&w.seller), advance_on(REAL));
}
