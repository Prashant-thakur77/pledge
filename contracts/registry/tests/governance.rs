mod common;
use common::*;
use pledge_registry::*;
use soroban_sdk::{testutils::Ledger, vec, BytesN};

#[test]
fn new_keys_wait_for_the_timelock() {
    let w = World::new();
    w.reg.revoke_key(&w.bytes(TEST_KID));
    let id = w.reg.propose(&Change::AddKey(World::key(&w.env)));
    assert_eq!(w.reg.proposal(&id).unwrap().ready_at, NOW + 2 * DAY);
    w.env.ledger().set_timestamp(NOW + 2 * DAY - 1);
    assert_eq!(w.reg.try_execute(&id), Err(Ok(Error::TimelockActive)));
    assert_eq!(w.reg.gov_key(&w.bytes(TEST_KID)), None);
    w.env.ledger().set_timestamp(NOW + 2 * DAY);
    w.reg.execute(&id);
    assert_eq!(w.reg.gov_key(&w.bytes(TEST_KID)), Some(World::key(&w.env)));
    assert_eq!(w.reg.try_execute(&id), Err(Ok(Error::NotFound)));
}

#[test]
fn withdrawn_proposals_cannot_run() {
    let w = World::new();
    let id = w.reg.propose(&Change::SetConfig(w.config.clone()));
    w.reg.withdraw_proposal(&id);
    w.env.ledger().set_timestamp(NOW + 3 * DAY);
    assert_eq!(w.reg.try_execute(&id), Err(Ok(Error::NotFound)));
    assert_eq!(w.reg.propose(&Change::SetConfig(w.config.clone())), id + 1);
}

#[test]
fn settings_change_after_the_timelock() {
    let w = World::new();
    let next = Config {
        advance_bps: 5_000,
        ..w.config.clone()
    };
    let id = w.reg.propose(&Change::SetConfig(next.clone()));
    assert_eq!(w.reg.config(), w.config);
    w.env.ledger().set_timestamp(NOW + 2 * DAY);
    w.reg.execute(&id);
    assert_eq!(w.reg.config(), next);
}

#[test]
fn unusable_settings_and_keys_are_refused() {
    let w = World::new();
    let c = &w.config;
    let mut feeds = c.feeds.clone();
    let eur = w.symbol("EUR");
    feeds.set(
        eur.clone(),
        Feed {
            decimals: 15,
            ..feeds.get(eur).unwrap()
        },
    );
    let mut tokens = c.tokens.clone();
    tokens.set(
        w.usdc.clone(),
        TokenInfo {
            currency: w.symbol("USD"),
            decimals: 19,
        },
    );
    for bad in [
        Config {
            advance_bps: 0,
            ..c.clone()
        },
        Config {
            advance_bps: 10_001,
            ..c.clone()
        },
        Config {
            max_deviation_bps: 0,
            ..c.clone()
        },
        Config {
            max_price_age: 0,
            ..c.clone()
        },
        Config {
            price_rounds: 0,
            ..c.clone()
        },
        // A shorter wait would let one proposal remove the wait for the next.
        Config {
            timelock: 2 * DAY - 1,
            ..c.clone()
        },
        Config { feeds, ..c.clone() },
        Config {
            tokens,
            ..c.clone()
        },
    ] {
        assert_eq!(
            w.reg.try_propose(&Change::SetConfig(bad)),
            Err(Ok(Error::BadConfig))
        );
    }
    let k = World::key(&w.env);
    let mut even = k.modulus.to_array();
    even[255] &= 0xfe;
    for bad in [
        GovKey {
            kid: w.bytes(""),
            ..k.clone()
        },
        GovKey {
            issuer: w.bytes(""),
            ..k.clone()
        },
        GovKey {
            not_after: k.not_before,
            ..k.clone()
        },
        GovKey {
            modulus: BytesN::from_array(&w.env, &even),
            ..k.clone()
        },
        GovKey {
            modulus: BytesN::from_array(&w.env, &[0; 256]),
            ..k.clone()
        },
    ] {
        assert_eq!(
            w.reg.try_propose(&Change::AddKey(bad)),
            Err(Ok(Error::BadConfig))
        );
    }
}

/// I6: run every governance function and compare the invoice and all balances.
#[test]
fn governance_cannot_touch_invoices_or_funds() {
    let w = World::new();
    let key = w.pledged();
    let state = || {
        (
            w.reg.record(&key),
            w.balance(&w.seller),
            w.balance(&w.factor),
            w.balance(&w.buyer),
            w.balance(&w.id),
        )
    };
    let before = state();
    let ids = vec![
        &w.env,
        w.reg.propose(&Change::AddKey(World::key(&w.env))),
        w.reg.propose(&Change::SetConfig(Config {
            advance_bps: 1,
            ..w.config.clone()
        })),
    ];
    w.env.ledger().set_timestamp(NOW + 2 * DAY);
    ids.iter().for_each(|id| w.reg.execute(&id));
    w.reg.revoke_key(&w.bytes(TEST_KID));
    assert_eq!(state(), before);
    // The buyer can still pay and the owner still receives.
    assert_eq!(
        w.reg.pay(&w.buyer, &key, &(1000 * UNIT), &w.usdc),
        1000 * UNIT
    );
}

#[test]
fn version_is_exposed() {
    assert_eq!(World::new().reg.version(), 2);
}
