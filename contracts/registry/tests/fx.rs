mod common;
use common::*;
use mock_oracle::{Asset, MockOracle, MockOracleClient, PriceData};
use pledge_registry::*;
use soroban_sdk::{symbol_short, vec, BytesN, Symbol, Vec};

const E14: i128 = 100_000_000_000_000;

fn history(w: &World, oracle: &MockOracleClient, code: Symbol, rounds: &[(i128, u64)]) {
    let mut h = Vec::new(&w.env);
    for (price, age) in rounds {
        h.push_back(PriceData {
            price: *price,
            timestamp: NOW - age,
        });
    }
    oracle.set_history(&Asset::Other(code), &h);
}

/// An invoice for 100,000.00 rupees.
fn rupees(w: &World) -> BytesN<32> {
    let key = w.reg.register(&w.seller, &w.qr(&Qr::default()), &0);
    w.reg.ask(&w.seller, &key, &w.terms(1));
    key
}

#[test]
fn converts_currencies() {
    let w = World::new();
    let key = rupees(&w);
    // 100,000 INR at 0.012 is 1,200 USD, of which 80% can be advanced.
    assert_eq!(w.reg.quote_max_advance(&key, &w.usdc), 960 * UNIT);
    // At 1.10 USD per euro, rounded down.
    assert_eq!(w.reg.quote_max_advance(&key, &w.eurc), 8_727_272_727);
    let unknown = AckClaim {
        currency: symbol_short!("JPY"),
        ..w.claim(1, 100)
    };
    let key = w.reg.ack(&w.buyer, &unknown);
    assert_eq!(
        w.reg.try_quote_max_advance(&key, &w.usdc),
        Err(Ok(Error::Unsupported))
    );
    assert_eq!(
        w.reg.try_quote_max_advance(&key, &w.other),
        Err(Ok(Error::Unsupported))
    );
}

#[test]
fn advances_are_capped_by_the_signed_amount() {
    let w = World::new();
    let key = rupees(&w);
    let pledge = |advance| {
        w.reg
            .try_pledge(&w.factor, &key, &advance, &w.usdc, &Level::GovSigned)
    };
    assert_eq!(pledge(1200 * UNIT + 1), Err(Ok(Error::AmountExceedsSigned)));
    assert_eq!(pledge(1200 * UNIT), Err(Ok(Error::AdvanceExceedsQuote)));
    assert_eq!(pledge(960 * UNIT + 1), Err(Ok(Error::AdvanceExceedsQuote)));
    assert_eq!(pledge(0), Err(Ok(Error::BadAmount)));
    assert_eq!(pledge(-1), Err(Ok(Error::BadAmount)));
    assert!(pledge(960 * UNIT).is_ok());
}

#[test]
fn the_debt_is_fixed_at_the_pledge() {
    let w = World::new();
    let key = rupees(&w);
    w.reg
        .pledge(&w.factor, &key, &UNIT, &w.usdc, &Level::GovSigned);
    w.oracle
        .set_fixed(&Asset::Other(symbol_short!("INR")), &(E14 / 10));
    assert_eq!(w.reg.record(&key).unwrap().owed, 1200 * UNIT);
}

#[test]
fn stale_or_missing_prices_stop_the_pledge() {
    let w = World::new();
    let key = rupees(&w);
    let inr = symbol_short!("INR");
    let p = 1_200_000_000_000;
    let stale: [&[(i128, u64)]; 5] = [
        &[(p, 901), (p, 1200), (p, 1500), (p, 1800)], // too old
        &[(p, 0), (p, 300), (p, 600)],                // too few earlier rounds
        &[(0, 0), (p, 300), (p, 600), (p, 900)],      // not a price
        &[(-p, 0), (p, 300), (p, 600), (p, 900)],
        &[],
    ];
    for rounds in stale {
        history(&w, &w.oracle, inr.clone(), rounds);
        assert_eq!(
            w.reg.try_quote_max_advance(&key, &w.usdc),
            Err(Ok(Error::OracleStale)),
            "{rounds:?}"
        );
        assert_eq!(
            w.reg
                .try_pledge(&w.factor, &key, &UNIT, &w.usdc, &Level::GovSigned),
            Err(Ok(Error::OracleStale))
        );
    }
    history(
        &w,
        &w.oracle,
        inr,
        &[(p, 900), (p, 1200), (p, 1500), (p, 1800)],
    );
    assert!(w.reg.try_quote_max_advance(&key, &w.usdc).is_ok());
}

#[test]
fn a_price_spike_stops_the_pledge() {
    let w = World::new();
    let key = rupees(&w);
    let p = 1_000_000_000_000;
    for (latest, ok) in [
        (105, true),
        (106, false),
        (95, true),
        (94, false),
        (10_000, false),
    ] {
        history(
            &w,
            &w.oracle,
            symbol_short!("INR"),
            &[(p * latest / 100, 0), (p, 300), (p, 600), (p, 900)],
        );
        let got = w.reg.try_quote_max_advance(&key, &w.usdc);
        if ok {
            assert!(got.is_ok(), "{latest}");
        } else {
            assert_eq!(got, Err(Ok(Error::OracleDeviation)), "{latest}");
        }
    }
}

#[test]
fn a_second_source_must_agree() {
    let mut w = World::new();
    let second = MockOracleClient::new(&w.env, &w.env.register(MockOracle, (&w.other,)));
    let inr = symbol_short!("INR");
    let feed = Feed {
        second: Some(second.address.clone()),
        ..w.config.feeds.get(inr.clone()).unwrap()
    };
    w.config.feeds.set(inr.clone(), feed);
    let id = w
        .env
        .register(Registry, (&w.config, vec![&w.env, World::key(&w.env)]));
    w.reg = RegistryClient::new(&w.env, &id);
    w.reg
        .bind(&w.seller, &Jurisdiction::India, &w.hash_id(SELLER_ID));
    let key = rupees(&w);
    let quote = || w.reg.try_quote_max_advance(&key, &w.usdc);
    assert_eq!(quote(), Err(Ok(Error::OracleStale)));
    second.set_fixed(&Asset::Other(inr.clone()), &1_210_000_000_000);
    assert!(quote().is_ok());
    second.set_fixed(&Asset::Other(inr), &1_500_000_000_000);
    assert_eq!(quote(), Err(Ok(Error::OracleDeviation)));
}

#[test]
fn absurd_amounts_fail_cleanly() {
    let w = World::new();
    let key = w.ack(1, i128::MAX);
    assert_eq!(
        w.reg.try_quote_max_advance(&key, &w.usdc),
        Err(Ok(Error::BadAmount))
    );
    for face in [0, -1, i128::MIN] {
        assert_eq!(
            w.reg.try_ack(&w.buyer, &w.claim(2, face)),
            Err(Ok(Error::BadAmount))
        );
    }
}
