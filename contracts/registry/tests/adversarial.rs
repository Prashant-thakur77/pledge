//! Attempts to break the registry with hostile callers, tokens and timing.
mod common;
use common::*;
use pledge_registry::*;
use soroban_sdk::{
    contract, contractimpl, map, symbol_short,
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    vec, Address, BytesN, Env, IntoVal, Val,
};

/// A token that fails, or calls back into the registry, during a transfer.
#[contract]
struct HostileToken;

#[contractimpl]
impl HostileToken {
    pub fn __constructor(env: Env, registry: Option<Address>, key: Option<BytesN<32>>) {
        env.storage().instance().set(&0u32, &(registry, key));
    }
    pub fn transfer(env: Env, from: Address, _to: Address, _amount: i128) {
        let (registry, key): (Option<Address>, Option<BytesN<32>>) =
            env.storage().instance().get(&0u32).unwrap();
        match (registry, key) {
            (Some(r), Some(k)) => RegistryClient::new(&env, &r).release(&from, &k),
            _ => panic!("no transfer for you"),
        }
    }
}

fn with_token(w: &mut World, reenter: bool) -> (Address, BytesN<32>) {
    let id = Address::generate(&w.env);
    let mut key_bytes = None;
    if reenter {
        // The key depends only on the buyer and the reference.
        key_bytes = Some(w.ack(1, 100_000));
    }
    let token = w
        .env
        .register(HostileToken, (reenter.then(|| id.clone()), key_bytes));
    w.config.tokens = map![
        &w.env,
        (
            token.clone(),
            TokenInfo {
                currency: symbol_short!("USD"),
                decimals: 7
            }
        )
    ];
    w.env
        .register_at(&id, Registry, (&w.config, vec![&w.env, World::key(&w.env)]));
    w.reg = RegistryClient::new(&w.env, &id);
    let key = w.ack(1, 100_000);
    w.reg.ask(
        &w.seller,
        &key,
        &Some(Ask {
            token: token.clone(),
            ..w.terms(1).unwrap()
        }),
    );
    (token, key)
}

/// I3: a failed transfer undoes the pledge.
#[test]
fn a_failing_token_leaves_no_trace() {
    for reenter in [false, true] {
        let mut w = World::new();
        let (token, key) = with_token(&mut w, reenter);
        let before = w.reg.record(&key);
        assert!(w
            .reg
            .try_pledge(&w.factor, &key, &UNIT, &token, &Level::Unverified)
            .is_err());
        assert_eq!(w.reg.record(&key), before);
        assert!(w.reg.is_free(&key));
        assert!(w.reg.offer(&key).is_some());
        assert_eq!(w.reg.exposure(&w.seller, &symbol_short!("USD")), 0);
    }
}

#[test]
fn an_unfunded_financier_gets_nothing() {
    let w = World::new();
    let key = w.offered();
    let poor = Address::generate(&w.env);
    assert!(w
        .reg
        .try_pledge(&poor, &key, &(800 * UNIT), &w.usdc, &Level::Unverified)
        .is_err());
    assert!(w.reg.is_free(&key));
}

#[test]
fn lock_needs_the_sellers_named_consent() {
    let w = World::new();
    let key = w.offered();
    let lock = |caller: &Address| {
        w.reg.try_lock(
            caller,
            &key,
            &w.factor,
            &(800 * UNIT),
            &w.usdc,
            &Level::Unverified,
        )
    };
    // An open offer is not enough, because nobody can see whether money moved.
    assert_eq!(lock(&w.other), Err(Ok(Error::NotOffered)));
    let named = Ask {
        financier: Some(w.other.clone()),
        ..w.terms(1).unwrap()
    };
    w.reg.ask(&w.seller, &key, &Some(named));
    assert_eq!(lock(&w.factor), Err(Ok(Error::NotOffered)));
    let receipt = lock(&w.other).unwrap().unwrap();
    assert_eq!(receipt.owner, w.factor);
    assert_eq!(w.balance(&w.seller), 0);
    assert_eq!(lock(&w.other), Err(Ok(Error::AlreadyPledged)));
}

/// The price of letting contracts and banks pay: whoever the seller names can
/// take the invoice, and the register does not ask for the money.
#[test]
fn a_named_account_can_take_an_invoice_and_pay_outside_the_ledger() {
    let w = World::new();
    let key = w.offered();
    let named = Ask {
        financier: Some(w.factor.clone()),
        ..w.terms(1).unwrap()
    };
    w.reg.ask(&w.seller, &key, &Some(named));
    let (lender, seller) = (w.balance(&w.factor), w.balance(&w.seller));
    w.reg.lock(
        &w.factor,
        &key,
        &w.factor,
        &(800 * UNIT),
        &w.usdc,
        &Level::Unverified,
    );
    assert_eq!(w.balance(&w.factor), lender);
    assert_eq!(w.balance(&w.seller), seller);
    assert_eq!(w.reg.owner_of(&key), Some(w.factor.clone()));
    // It is taken for everyone else, and stays used once the buyer has paid by bank too.
    w.reg.release(&w.factor, &key);
    assert_eq!(
        w.reg.try_ask(&w.seller, &key, &w.terms(1)),
        Err(Ok(Error::Closed))
    );
}

#[test]
fn a_dust_advance_cannot_capture_an_invoice() {
    let w = World::new();
    let key = w.ack(1, 100_000);
    w.reg.ask(&w.seller, &key, &w.terms(700 * UNIT));
    assert_eq!(
        w.reg
            .try_pledge(&w.other, &key, &1, &w.usdc, &Level::Unverified),
        Err(Ok(Error::NotOffered))
    );
}

#[test]
fn dust_payments_cannot_overrun_the_debt() {
    let w = World::new();
    let key = w.ack(1, 1); // one cent
    w.reg.ask(&w.seller, &key, &w.terms(1));
    w.reg
        .pledge(&w.factor, &key, &1, &w.usdc, &Level::Unverified);
    let owed = w.reg.record(&key).unwrap().owed;
    for _ in 0..10 {
        assert_eq!(w.reg.pay(&w.buyer, &key, &1, &w.usdc), 1);
    }
    assert_eq!(w.reg.pay(&w.buyer, &key, &i128::MAX, &w.usdc), owed - 10);
    assert_eq!(w.reg.record(&key).unwrap().paid, owed);
}

#[test]
fn a_seller_cannot_turn_an_acknowledgement_into_two() {
    let w = World::new();
    let first = w.ack(1, 100_000);
    let larger = AckClaim {
        face: 900_000,
        ..w.claim(1, 0)
    };
    assert_eq!(
        w.reg.try_ack(&w.buyer, &larger),
        Err(Ok(Error::AlreadyRegistered))
    );
    assert_ne!(first, w.ack(2, 100_000));
}

/// Calls each entry point with a valid signature from the wrong account.
#[test]
fn every_entry_point_checks_its_signer() {
    let w = World::new();
    let key = w.offered();
    let pledged = {
        let k = w.ack(2, 100_000);
        w.reg.ask(&w.seller, &k, &w.terms(1));
        w.reg
            .pledge(&w.factor, &k, &UNIT, &w.usdc, &Level::Unverified);
        k
    };
    let e = &w.env;
    let mallory = Address::generate(e);
    let id = w.hash_id("other");
    let claim = PlainClaim {
        commitment: id.clone(),
        buyer_ref: id.clone(),
        face: 1,
        currency: symbol_short!("USD"),
    };
    let why = symbol_short!("X");
    let calls: Vec<(&str, soroban_sdk::Vec<Val>)> = std::vec![
        (
            "register",
            (&w.seller, Evidence::Unverified(claim), 0u64).into_val(e),
        ),
        ("ack", (&w.buyer, w.claim(3, 5)).into_val(e)),
        ("bind", (&w.seller, Jurisdiction::India, &id).into_val(e)),
        (
            "unbind",
            (Jurisdiction::India, w.hash_id(SELLER_ID)).into_val(e),
        ),
        ("ask", (&w.seller, &key, None::<Ask>).into_val(e)),
        (
            "pledge",
            (&w.factor, &key, UNIT, &w.usdc, Level::Unverified).into_val(e),
        ),
        (
            "lock",
            (&w.factor, &key, &w.factor, UNIT, &w.usdc, Level::Unverified).into_val(e),
        ),
        ("cancel", (&w.seller, &key).into_val(e)),
        ("dispute", (&w.buyer, &key, &why).into_val(e)),
        ("pay", (&w.buyer, &pledged, 1i128, &w.usdc).into_val(e)),
        (
            "transfer_pledge",
            (&w.factor, &pledged, &mallory).into_val(e),
        ),
        ("release", (&w.factor, &pledged).into_val(e)),
        ("propose", (Change::AddKey(World::key(e)),).into_val(e)),
        ("withdraw_proposal", (0u32,).into_val(e)),
        ("revoke_key", (w.bytes(TEST_KID),).into_val(e)),
    ];
    w.reg.dispute(&w.buyer, &w.ack(4, 1), &why);
    let disputed = w.reg.record(&w.ack(5, 1)).unwrap().key;
    w.reg.dispute(&w.buyer, &disputed, &why);
    let resolve = ("resolve", (&disputed, true).into_val(e));

    for (f, args) in calls.into_iter().chain([resolve]) {
        let invoke = MockAuthInvoke {
            contract: &w.id,
            fn_name: f,
            args: args.clone(),
            sub_invokes: &[],
        };
        e.mock_auths(&[MockAuth {
            address: &mallory,
            invoke: &invoke,
        }]);
        let r = e.try_invoke_contract::<Val, soroban_sdk::Error>(
            &w.id,
            &soroban_sdk::Symbol::new(e, f),
            args,
        );
        assert!(r.is_err(), "{f} accepted the wrong signer");
        let is_contract_error =
            matches!(&r, Err(Ok(err)) if err.is_type(soroban_sdk::xdr::ScErrorType::Contract));
        assert!(!is_contract_error, "{f} failed for another reason: {r:?}");
    }
}
