#[path = "../../registry/tests/common/mod.rs"]
mod common;
use common::*;
use mock_oracle::{Asset as MockAsset, MockOracle, MockOracleClient, PriceData as MockPrice};
use pledge_registry::{Error as RegisterError, Feed as RegisterFeed, Registry, RegistryClient};
use price_guard::*;
use proptest::prelude::*;
use soroban_sdk::{
    contract, contractimpl, map, symbol_short,
    testutils::{storage::Instance as _, Address as _, Ledger},
    vec, Address, BytesN, Env, Symbol, Vec, I256,
};

const E14: i128 = 100_000_000_000_000;
const MINUTE: u64 = 60;
const HOUR: u64 = 60 * MINUTE;

/// A Chainlink-shaped proxy with one feed, set by hand.
#[contract]
struct FakeProxy;

#[contractimpl]
impl FakeProxy {
    pub fn set(env: Env, answer: i128, timestamp: u64) {
        env.storage().instance().set(&0u32, &(answer, timestamp));
    }

    pub fn latest_round(env: Env, _data_id: BytesN<32>, _decimals: u32) -> Round {
        let (answer, timestamp): (i128, u64) = env.storage().instance().get(&0u32).unwrap();
        Round {
            answer: I256::from_i128(&env, answer),
            round_id: 1,
            timestamp,
        }
    }
}

struct Desk {
    w: World,
    guard: PriceGuardClient<'static>,
    fiat: MockOracleClient<'static>,
    market: MockOracleClient<'static>,
    proxy: FakeProxyClient<'static>,
}

fn eur() -> Asset {
    Asset::Other(symbol_short!("EUR"))
}

fn feed_id(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[7; 32])
}

impl Desk {
    /// Two feeds of one provider and one of another, all at 1.10.
    fn new() -> Self {
        let w = World::new();
        let env = &w.env;
        let oracle =
            || MockOracleClient::new(env, &env.register(MockOracle, (&Address::generate(env),)));
        let (fiat, market) = (oracle(), oracle());
        let proxy = FakeProxyClient::new(env, &env.register(FakeProxy, ()));
        let rules = Rules {
            assets: map![
                env,
                (
                    symbol_short!("EUR"),
                    sources(env, &fiat.address, &market.address, &proxy.address)
                )
            ],
            min_providers: 2,
            max_spread_bps: 200,
            resolution: 300,
        };
        let guard = PriceGuardClient::new(env, &env.register(PriceGuard, (rules,)));
        let d = Self {
            guard,
            fiat,
            market,
            proxy,
            w,
        };
        d.fiat(11 * E14 / 10, 0);
        d.market(11 * E14 / 10, 0);
        d.proxy.set(&(11 * E14 / 10 * 10_000), &(NOW - 20 * HOUR));
        d
    }

    fn rounds(&self, price: i128, age: u64) -> Vec<MockPrice> {
        let mut h = Vec::new(&self.w.env);
        for i in 0..5 {
            h.push_back(MockPrice {
                price,
                timestamp: NOW - age - i * 5 * MINUTE,
            });
        }
        h
    }

    fn fiat(&self, price: i128, age: u64) {
        let asset = MockAsset::Other(symbol_short!("EUR"));
        self.fiat.set_history(&asset, &self.rounds(price, age));
    }

    fn market(&self, price: i128, age: u64) {
        let asset = MockAsset::Other(symbol_short!("EURC"));
        self.market.set_history(&asset, &self.rounds(price, age));
    }

    fn price(&self) -> Option<i128> {
        self.guard.lastprice(&eur()).map(|p| p.price)
    }
}

fn sources(env: &Env, fiat: &Address, market: &Address, proxy: &Address) -> Vec<Source> {
    let sep40 = |oracle: &Address, code: &str| Source {
        provider: symbol_short!("reflector"),
        feed: Feed::Sep40(oracle.clone(), Asset::Other(Symbol::new(env, code))),
        decimals: 14,
        max_age: 30 * MINUTE,
    };
    vec![
        env,
        sep40(fiat, "EUR"),
        sep40(market, "EURC"),
        Source {
            provider: symbol_short!("chainlink"),
            feed: Feed::Chainlink(proxy.clone(), feed_id(env)),
            decimals: 18,
            max_age: 25 * HOUR,
        },
    ]
}

#[test]
fn answers_with_the_median_at_fourteen_decimals() {
    let d = Desk::new();
    assert_eq!(d.price(), Some(11 * E14 / 10));
    d.fiat(1_101 * E14 / 1_000, 0);
    d.market(1_099 * E14 / 1_000, 5 * MINUTE);
    let p = d.guard.lastprice(&eur()).unwrap();
    assert_eq!((p.price, p.timestamp), (11 * E14 / 10, NOW));
    assert_eq!((d.guard.decimals(), d.guard.resolution()), (14, 300));
}

#[test]
fn two_feeds_of_one_provider_are_not_enough() {
    let d = Desk::new();
    d.proxy.set(&(11 * E14 / 10 * 10_000), &(NOW - 26 * HOUR));
    assert_eq!(d.price(), None);
    let answers = d.guard.answers(&eur());
    assert!(answers.get(0).unwrap().counted);
    assert!(!answers.get(2).unwrap().counted);
}

#[test]
fn one_feed_of_each_provider_is_enough() {
    let d = Desk::new();
    d.market(11 * E14 / 10, HOUR);
    d.proxy.set(&(1_102 * E14 / 1_000 * 10_000), &NOW);
    assert_eq!(d.price(), Some(1_101 * E14 / 1_000));
}

#[test]
fn a_feed_that_fails_or_answers_nonsense_is_left_out() {
    let d = Desk::new();
    // No history at all, zero, negative, and a price from the future.
    d.market
        .set_history(&MockAsset::Other(symbol_short!("EURC")), &vec![&d.w.env]);
    assert_eq!(d.price(), Some(11 * E14 / 10));
    d.market(0, 0);
    assert_eq!(d.price(), Some(11 * E14 / 10));
    d.market(-5, 0);
    assert_eq!(d.price(), Some(11 * E14 / 10));
    d.proxy.set(&(11 * E14 / 10 * 10_000), &(NOW + 1));
    assert_eq!(d.price(), None);
    // A proxy that is not a contract.
    let env = &d.w.env;
    let mut rules = d.guard.rules();
    let gone = Address::generate(env);
    let list = sources(env, &d.fiat.address, &d.market.address, &gone);
    rules.assets.set(symbol_short!("EUR"), list);
    let guard = PriceGuardClient::new(env, &env.register(PriceGuard, (rules,)));
    assert_eq!(guard.lastprice(&eur()), None);
}

#[test]
fn sources_that_disagree_give_no_price() {
    let d = Desk::new();
    d.fiat(1_122 * E14 / 1_000, 0); // exactly 2% above
    assert!(d.price().is_some());
    d.fiat(1_122 * E14 / 1_000 + 1, 0);
    assert_eq!(d.price(), None);
    assert_eq!(d.guard.prices(&eur(), &4), None);
}

#[test]
fn unknown_assets_have_no_price() {
    let d = Desk::new();
    let other = Asset::Other(symbol_short!("GBP"));
    assert_eq!(d.guard.lastprice(&other), None);
    assert_eq!(d.guard.prices(&other, &3), None);
    assert_eq!(d.guard.lastprice(&Asset::Stellar(d.w.usdc.clone())), None);
    assert!(d.guard.answers(&other).is_empty());
}

#[test]
fn history_starts_with_the_guarded_price() {
    let d = Desk::new();
    d.fiat(1_104 * E14 / 1_000, 0);
    let rounds = d.guard.prices(&eur(), &4).unwrap();
    assert_eq!(rounds.len(), 4);
    assert_eq!(rounds.get(0).unwrap().price, 11 * E14 / 10);
    assert_eq!(rounds.get(1).unwrap().price, 1_104 * E14 / 1_000);
    assert_eq!(rounds.get(1).unwrap().timestamp, NOW - 5 * MINUTE);
}

#[test]
fn bad_rules_are_refused() {
    let d = Desk::new();
    let env = &d.w.env;
    let good = d.guard.rules();
    let list = good.assets.get(symbol_short!("EUR")).unwrap();
    let with = |sources: Vec<Source>| Rules {
        assets: map![env, (symbol_short!("EUR"), sources)],
        ..good.clone()
    };
    let edited = |change: &dyn Fn(&mut Source)| {
        let mut first = list.get(0).unwrap();
        change(&mut first);
        vec![env, first, list.get(1).unwrap(), list.get(2).unwrap()]
    };
    let bad = [
        Rules {
            min_providers: 1,
            ..good.clone()
        },
        Rules {
            min_providers: 3,
            ..good.clone()
        },
        Rules {
            max_spread_bps: 0,
            ..good.clone()
        },
        Rules {
            max_spread_bps: 10_000,
            ..good.clone()
        },
        Rules {
            resolution: 0,
            ..good.clone()
        },
        Rules {
            assets: map![env],
            ..good.clone()
        },
        with(list.slice(..2)), // one provider
        with(vec![env, list.get(2).unwrap(), list.get(0).unwrap()]), // no history
        with(edited(&|s| s.max_age = 0)),
        with(edited(&|s| s.decimals = 19)),
    ];
    for rules in bad {
        let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            env.register(PriceGuard, (rules.clone(),))
        }));
        assert!(made.is_err(), "{rules:?}");
    }
}

/// The register reads the guard as it reads any oracle.
#[test]
fn the_register_stops_when_the_guard_does() {
    let mut d = Desk::new();
    let feed = RegisterFeed {
        oracle: d.guard.address.clone(),
        second: None,
        decimals: 14,
        mock: false,
    };
    d.w.config.feeds.set(symbol_short!("EUR"), feed);
    let env = d.w.env.clone();
    let id = env.register(Registry, (&d.w.config, vec![&env, World::key(&env)]));
    d.w.reg = RegistryClient::new(&env, &id);
    d.w.reg.bind(
        &d.w.seller,
        &pledge_registry::Jurisdiction::India,
        &d.w.hash_id(SELLER_ID),
    );
    let key = d.w.reg.register(&d.w.seller, &d.w.qr(&Qr::default()), &0);
    // 100,000 INR at 0.012 is 1,200 USD; 80% of it in euros at 1.10.
    let quote = || d.w.reg.try_quote_max_advance(&key, &d.w.eurc);
    assert_eq!(quote(), Ok(Ok(8_727_272_727)));
    // One of the fast feeds stops. The slow one alone must not look stale.
    d.market(11 * E14 / 10, HOUR);
    assert_eq!(quote(), Ok(Ok(8_727_272_727)));
    // One provider's price is bought and doubles.
    d.fiat(22 * E14 / 10, 0);
    d.market(22 * E14 / 10, 0);
    assert_eq!(quote(), Err(Ok(RegisterError::OracleStale)));
    // The other one goes silent.
    d.fiat(11 * E14 / 10, 0);
    d.market(11 * E14 / 10, 0);
    d.proxy.set(&(11 * E14 / 10 * 10_000), &(NOW - 26 * HOUR));
    assert_eq!(quote(), Err(Ok(RegisterError::OracleStale)));
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(400))]

    /// Whatever the feeds say, a price that is given lies between two honest
    /// feeds stretched by the permitted spread, and never comes from one
    /// provider alone.
    #[test]
    fn one_liar_moves_the_price_by_no_more_than_the_spread(
        honest in 1_000_000i128..=5 * E14,
        lie in prop_oneof![1i128..=20 * E14, Just(0), Just(-1), Just(i128::MAX / 2)],
        liar in 0usize..3,
        ages in prop::array::uniform3(0u64..=2 * HOUR),
    ) {
        let d = Desk::new();
        let mut p = [honest; 3];
        p[liar] = lie;
        d.fiat(p[0], ages[0]);
        d.market(p[1], ages[1]);
        d.proxy.set(&p[2].saturating_mul(10_000), &(NOW - ages[2]));
        let fresh = [ages[0] <= 30 * MINUTE, ages[1] <= 30 * MINUTE, true];
        let got = d.price();
        if let Some(price) = got {
            prop_assert!(fresh[0] || fresh[1], "one provider alone was believed");
            prop_assert!((price - honest).abs() * 10_000 <= honest * 204, "{price} {honest}");
        }
        // With no lie in play, and both providers fresh, there is a price.
        if lie == honest && (fresh[0] || fresh[1]) {
            prop_assert_eq!(got, Some(honest));
        }
    }
}

/// Readers ask for a price. The guard must not leave the ledger while they do.
#[test]
fn each_price_keeps_the_guard_for_another_120_days() {
    const LEDGERS: u32 = 17_280;
    let d = Desk::new();
    let env = &d.w.env;
    env.ledger().with_mut(|l| l.min_persistent_entry_ttl = 100);
    let guard = PriceGuardClient::new(env, &env.register(PriceGuard, (d.guard.rules(),)));
    let left = || env.as_contract(&guard.address, || env.storage().instance().get_ttl());
    assert!(guard.lastprice(&eur()).is_some());
    assert_eq!(left(), 120 * LEDGERS);
    env.ledger().with_mut(|l| l.sequence_number += 2 * LEDGERS);
    assert_eq!(left(), 118 * LEDGERS);
    assert!(guard.lastprice(&eur()).is_some());
    assert_eq!(left(), 120 * LEDGERS);
}
