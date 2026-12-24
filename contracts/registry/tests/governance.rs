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
fn a_revoked_key_does_not_come_back_through_an_older_proposal() {
    let w = World::new();
    let kid = w.bytes(TEST_KID);
    let old = w.reg.propose(&Change::AddKey(World::key(&w.env)));
    w.env.ledger().set_timestamp(NOW + 3 * DAY);
    w.reg.revoke_key(&kid);
    assert_eq!(w.reg.try_execute(&old), Err(Ok(Error::Superseded)));
    assert_eq!(w.reg.gov_key(&kid), None);

    // Proposed again after the revocation, it waits its two days and works.
    let new = w.reg.propose(&Change::AddKey(World::key(&w.env)));
    w.env.ledger().set_timestamp(NOW + 5 * DAY);
    w.reg.execute(&new);
    assert_eq!(w.reg.gov_key(&kid), Some(World::key(&w.env)));
    assert_eq!(w.reg.try_execute(&old), Err(Ok(Error::Superseded)));
}

/// A key can be revoked before it is ever active.
#[test]
fn revoking_a_key_also_stops_the_proposal_that_would_add_it() {
    let w = World::new();
    let k = GovKey {
        kid: w.bytes("NEW-KEY"),
        ..World::key(&w.env)
    };
    let id = w.reg.propose(&Change::AddKey(k.clone()));
    // The proposal of another key is not affected.
    let other = GovKey {
        kid: w.bytes("OTHER-KEY"),
        ..k.clone()
    };
    let kept = w.reg.propose(&Change::AddKey(other.clone()));
    w.reg.revoke_key(&k.kid);
    w.env.ledger().set_timestamp(NOW + 2 * DAY);
    assert_eq!(w.reg.try_execute(&id), Err(Ok(Error::Superseded)));
    w.reg.execute(&kept);
    assert_eq!(w.reg.gov_key(&k.kid), None);
    assert_eq!(w.reg.gov_key(&other.kid), Some(other));
}

#[test]
fn an_older_proposal_cannot_undo_a_newer_one() {
    let w = World::new();
    let settings = |bps| {
        Change::SetConfig(Config {
            advance_bps: bps,
            ..w.config.clone()
        })
    };
    let older = w.reg.propose(&settings(5_000));
    let newer = w.reg.propose(&settings(6_000));
    let key = w.reg.propose(&Change::AddKey(World::key(&w.env)));
    w.env.ledger().set_timestamp(NOW + 2 * DAY);
    w.reg.execute(&newer);
    assert_eq!(w.reg.try_execute(&older), Err(Ok(Error::Superseded)));
    assert_eq!(w.reg.config().advance_bps, 6_000);
    // A change of another kind is not affected, whatever its number.
    w.reg.execute(&key);
}

#[test]
fn a_proposal_nobody_carried_out_runs_out() {
    let w = World::new();
    let id = w.reg.propose(&Change::SetConfig(Config {
        advance_bps: 5_000,
        ..w.config.clone()
    }));
    let last = NOW + 2 * DAY + 14 * DAY;
    w.env.ledger().set_timestamp(last + 1);
    assert_eq!(w.reg.try_execute(&id), Err(Ok(Error::Superseded)));
    assert_eq!(w.reg.config(), w.config);
    w.env.ledger().set_timestamp(last);
    w.reg.execute(&id);
    assert_eq!(w.reg.config().advance_bps, 5_000);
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
    assert_eq!(World::new().reg.version(), 3);
}
