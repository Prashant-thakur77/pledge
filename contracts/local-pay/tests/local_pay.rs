//! Paying invoices from local-currency tokens, against the real register and a
//! test exchange with the Soroswap router's interface and arithmetic.
//!
//! Only the payer's signature is mocked. The contract's authority to move its
//! own tokens through the router and the register is checked for real, so a
//! missing authorization fails these tests.
mod amm;
#[path = "../../registry/tests/common/mod.rs"]
mod common;
use amm::{amount_in, TestAmm};
use common::*;
use pledge_local_pay::{Error, LocalPay, LocalPayClient};
use pledge_registry::{Level, Status};
use soroban_sdk::{
    testutils::{
        storage::Instance as _, Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, IntoVal, InvokeError, Symbol, Vec,
};

/// Local tokens per USDC in the test pool. A MOCK rate.
const RATE: i128 = 5;
const POOL_USDC: i128 = 100_000 * UNIT;
const POOL_LOCAL: i128 = RATE * POOL_USDC;
const WALLET: i128 = 10_000 * UNIT;
const DEADLINE: u64 = NOW + 600;

struct Desk {
    w: World,
    pay: LocalPayClient<'static>,
    local: Address,
    amm: Address,
    payer: Address,
}

fn desk() -> Desk {
    let w = World::new();
    let local = w
        .env
        .register_stellar_asset_contract_v2(Address::generate(&w.env))
        .address();
    let amm = w.env.register(TestAmm, ());
    StellarAssetClient::new(&w.env, &local).mint(&amm, &POOL_LOCAL);
    StellarAssetClient::new(&w.env, &w.usdc).mint(&amm, &POOL_USDC);
    let payer = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &local).mint(&payer, &WALLET);
    let id = w.env.register(LocalPay, (&w.id, &amm));
    Desk {
        pay: LocalPayClient::new(&w.env, &id),
        w,
        local,
        amm,
        payer,
    }
}

impl Desk {
    fn path(&self) -> Vec<Address> {
        vec![&self.w.env, self.local.clone(), self.w.usdc.clone()]
    }

    fn local_balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.w.env, &self.local).balance(who)
    }

    /// The payer signs for this call and for moving `max_in` of local tokens
    /// to the contract, and for nothing else.
    fn sign(&self, key: &BytesN<32>, path: &Vec<Address>, max_in: i128, deadline: u64) {
        let env = &self.w.env;
        self.w.env.mock_auths(&[MockAuth {
            address: &self.payer,
            invoke: &MockAuthInvoke {
                contract: &self.pay.address,
                fn_name: "pay_local",
                args: (
                    self.payer.clone(),
                    key.clone(),
                    path.clone(),
                    max_in,
                    deadline,
                )
                    .into_val(env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &self.local,
                    fn_name: "transfer",
                    args: (self.payer.clone(), self.pay.address.clone(), max_in).into_val(env),
                    sub_invokes: &[],
                }],
            },
        }]);
    }

    fn pay(&self, key: &BytesN<32>, max_in: i128) -> Result<(i128, i128), String> {
        let path = self.path();
        self.sign(key, &path, max_in, DEADLINE);
        match self
            .pay
            .try_pay_local(&self.payer, key, &path, &max_in, &DEADLINE)
        {
            Ok(Ok(v)) => Ok(v),
            Ok(Err(e)) => Err(format!("{e:?}")),
            Err(Ok(e)) => Err(format!("{e:?}")),
            Err(Err(e)) => Err(format!("{e:?}")),
        }
    }

    fn due(&self, key: &BytesN<32>) -> i128 {
        let r = self.w.reg.record(key).unwrap();
        r.owed - r.paid
    }

    /// Every balance the contract could touch.
    fn balances(&self) -> [i128; 7] {
        let w = &self.w;
        [
            self.local_balance(&self.payer),
            self.local_balance(&self.amm),
            self.local_balance(&self.pay.address),
            w.balance(&self.amm),
            w.balance(&self.pay.address),
            w.balance(&w.factor),
            w.balance(&self.payer),
        ]
    }
}

fn contract_error(code: u32) -> String {
    format!("{:?}", InvokeError::Contract(code))
}

#[test]
fn the_owner_receives_usdc_bought_with_local_tokens() {
    let d = desk();
    let key = d.w.pledged();
    let owed = d.due(&key);
    let cost = amount_in(owed, POOL_LOCAL, POOL_USDC).unwrap();
    assert_eq!(d.pay.quote(&key, &d.path()), cost);
    let factor_before = d.w.balance(&d.w.factor);

    let (spent, paid) = d.pay(&key, cost + 50 * UNIT).unwrap();

    assert_eq!((spent, paid), (cost, owed));
    assert_eq!(d.w.balance(&d.w.factor), factor_before + owed);
    assert_eq!(d.w.reg.record(&key).unwrap().status, Status::Paid);
    // The payer gave exactly what the swap took; the rest came back.
    assert_eq!(d.local_balance(&d.payer), WALLET - cost);
    assert_eq!(d.local_balance(&d.amm), POOL_LOCAL + cost);
    assert_eq!(d.w.balance(&d.amm), POOL_USDC - owed);
    // The contract keeps nothing.
    assert_eq!(d.local_balance(&d.pay.address), 0);
    assert_eq!(d.w.balance(&d.pay.address), 0);
    // The rate came from the pool: 0.3% fee plus price impact above 5.
    assert!(cost > RATE * owed && cost < RATE * owed * 1_02 / 100);
}

#[test]
fn the_payment_is_one_event_from_the_contract() {
    let d = desk();
    let key = d.w.pledged();
    d.pay(&key, WALLET).unwrap();
    let events =
        d.w.env
            .events()
            .all()
            .filter_by_contract(&d.pay.address)
            .events()
            .to_vec();
    assert_eq!(events.len(), 1);
}

#[test]
fn a_swap_dearer_than_max_in_moves_nothing() {
    let d = desk();
    let key = d.w.pledged();
    let cost = d.pay.quote(&key, &d.path());
    let before = d.balances();
    assert_eq!(
        d.pay(&key, cost - 1),
        Err(format!("{:?}", Error::MaxInExceeded))
    );
    assert_eq!(d.balances(), before);
    assert_eq!(d.w.reg.record(&key).unwrap().status, Status::Pledged);
    // At exactly the quote it goes through.
    assert_eq!(d.pay(&key, cost).unwrap().0, cost);
}

#[test]
fn an_unfinanced_invoice_is_refused_by_the_register() {
    let d = desk();
    let key = d.w.offered();
    assert_eq!(d.pay.quote(&key, &d.path()), 0);
    let before = d.balances();
    // The register's error 17 is NothingOwed.
    assert_eq!(d.pay(&key, WALLET), Err(contract_error(17)));
    assert_eq!(d.balances(), before);
    assert_eq!(d.w.reg.record(&key).unwrap().status, Status::Registered);
}

#[test]
fn a_paid_invoice_is_refused_by_the_register() {
    let d = desk();
    let key = d.w.pledged();
    d.pay(&key, WALLET).unwrap();
    let before = d.balances();
    assert_eq!(d.pay(&key, WALLET), Err(contract_error(17)));
    assert_eq!(d.balances(), before);
}

#[test]
fn a_disputed_invoice_is_refused_and_the_swap_is_undone() {
    let d = desk();
    let key = d.w.pledged();
    d.w.reg
        .dispute(&d.w.buyer, &key, &Symbol::new(&d.w.env, "late"));
    let before = d.balances();
    // The register's error 16 is Disputed. The swap ran first and is rolled back.
    assert_eq!(d.pay(&key, WALLET), Err(contract_error(16)));
    assert_eq!(d.balances(), before);
}

#[test]
fn only_what_is_still_owed_is_bought() {
    let d = desk();
    let key = d.w.pledged();
    d.w.reg.pay(&d.w.buyer, &key, &(300 * UNIT), &d.w.usdc);
    let due = d.due(&key);
    let cost = amount_in(due, POOL_LOCAL, POOL_USDC).unwrap();
    assert_eq!(d.pay(&key, WALLET).unwrap(), (cost, due));
    assert_eq!(d.w.reg.record(&key).unwrap().status, Status::Paid);
}

#[test]
fn bad_inputs_are_refused_before_anything_moves() {
    let d = desk();
    let key = d.w.pledged();
    let before = d.balances();
    assert_eq!(d.pay(&key, 0), Err(format!("{:?}", Error::BadAmount)));
    let unknown = BytesN::from_array(&d.w.env, &[9; 32]);
    assert_eq!(
        d.pay(&unknown, WALLET),
        Err(format!("{:?}", Error::NotFound))
    );
    let short = vec![&d.w.env, d.local.clone()];
    d.sign(&key, &short, WALLET, DEADLINE);
    assert_eq!(
        d.pay
            .try_pay_local(&d.payer, &key, &short, &WALLET, &DEADLINE),
        Err(Ok(Error::BadPath))
    );
    assert_eq!(d.balances(), before);
}

#[test]
fn an_expired_deadline_is_refused_by_the_router() {
    let d = desk();
    let key = d.w.pledged();
    let path = d.path();
    d.sign(&key, &path, WALLET, NOW);
    let before = d.balances();
    let result = d.pay.try_pay_local(&d.payer, &key, &path, &WALLET, &NOW);
    // The test exchange's error 503 is Soroswap's RouterDeadlineExpired.
    assert_eq!(result, Err(Err(InvokeError::Contract(503))));
    assert_eq!(d.balances(), before);
}

#[test]
fn nobody_can_pay_from_someone_elses_tokens() {
    let d = desk();
    let key = d.w.pledged();
    let path = d.path();
    // Signed by someone other than the payer.
    let thief = Address::generate(&d.w.env);
    d.w.env.mock_auths(&[MockAuth {
        address: &thief,
        invoke: &MockAuthInvoke {
            contract: &d.pay.address,
            fn_name: "pay_local",
            args: (d.payer.clone(), key.clone(), path.clone(), WALLET, DEADLINE).into_val(&d.w.env),
            sub_invokes: &[],
        },
    }]);
    let before = d.balances();
    assert!(d
        .pay
        .try_pay_local(&d.payer, &key, &path, &WALLET, &DEADLINE)
        .is_err());
    assert_eq!(d.balances(), before);
}

#[test]
fn the_payer_must_sign_for_the_amount_moved() {
    let d = desk();
    let key = d.w.pledged();
    let path = d.path();
    // The payer approves the call but a smaller transfer than max_in.
    d.w.env.mock_auths(&[MockAuth {
        address: &d.payer,
        invoke: &MockAuthInvoke {
            contract: &d.pay.address,
            fn_name: "pay_local",
            args: (d.payer.clone(), key.clone(), path.clone(), WALLET, DEADLINE).into_val(&d.w.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &d.local,
                fn_name: "transfer",
                args: (d.payer.clone(), d.pay.address.clone(), WALLET - 1).into_val(&d.w.env),
                sub_invokes: &[],
            }],
        },
    }]);
    assert!(d
        .pay
        .try_pay_local(&d.payer, &key, &path, &WALLET, &DEADLINE)
        .is_err());
}

#[test]
fn a_quote_is_for_what_is_still_owed_along_a_real_path() {
    let d = desk();
    let key = d.w.pledged();
    d.w.reg.pay(&d.w.buyer, &key, &(300 * UNIT), &d.w.usdc);
    let cost = amount_in(d.due(&key), POOL_LOCAL, POOL_USDC).unwrap();
    assert_eq!(d.pay.quote(&key, &d.path()), cost);
    assert_eq!(
        d.pay.try_quote(&key, &vec![&d.w.env, d.local.clone()]),
        Err(Ok(Error::BadPath))
    );
}

#[test]
fn a_swap_that_takes_everything_sends_nothing_back() {
    let d = desk();
    let key = d.w.pledged();
    let moves = |max_in: i128| {
        d.pay(&key, max_in).unwrap();
        let all = d.w.env.events().all().filter_by_contract(&d.local);
        all.events().len()
    };
    // In to the contract and on to the exchange. There is no third move of zero.
    assert_eq!(moves(d.pay.quote(&key, &d.path())), 2);
}

/// The ledger drops what nobody pays to keep. A payment keeps the contract for
/// another 120 days, once a day has passed since the last time.
#[test]
fn each_payment_keeps_the_contract_for_120_days() {
    const LEDGERS: u32 = 17_280;
    let d = desk();
    let left = || {
        d.w.env
            .as_contract(&d.pay.address, || d.w.env.storage().instance().get_ttl())
    };
    let pass = |ledgers: u32| d.w.env.ledger().with_mut(|l| l.sequence_number += ledgers);
    let financed = |n: u8| {
        let key = d.w.ack(n, 10_000);
        d.w.reg.ask(&d.w.seller, &key, &d.w.terms(UNIT));
        d.w.reg
            .pledge(&d.w.factor, &key, &UNIT, &d.w.usdc, &Level::BuyerAcked);
        key
    };
    let (first, second) = (financed(1), financed(2));
    pass(left() - 119 * LEDGERS - 1);
    d.pay(&first, WALLET / 2).unwrap();
    assert_eq!(left(), 119 * LEDGERS + 1);
    pass(1);
    d.pay(&second, WALLET / 2).unwrap();
    assert_eq!(left(), 120 * LEDGERS);
}
