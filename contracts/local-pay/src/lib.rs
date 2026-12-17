//! # Local-currency payment
//!
//! Lets a buyer pay an invoice with tokens in their own currency. In one
//! transaction [`pay_local`](LocalPay::pay_local) takes up to `max_in` of the
//! buyer's tokens, swaps them through an exchange router for exactly what the
//! register says is still owed, and pays the register as the payer. The
//! register sends the money to whoever owns the invoice, as with any payment.
//! What the swap did not need goes back to the buyer.
//!
//! The router follows the Soroswap router's interface. The exchange rate is
//! whatever its pool gives at that moment; this contract sets no price.
//!
//! This contract checks nothing about the invoice itself. It asks the
//! register what is owed and lets the register's `pay` accept or refuse.
#![no_std]

use pledge_kit::register;
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    token::TokenClient,
    vec, Address, BytesN, Env, IntoVal, Symbol, Vec,
};

/// 120 days, at five seconds per ledger.
const BUMP_TO: u32 = 120 * 17_280;
const BUMP_AT: u32 = BUMP_TO - 17_280;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The register has no such invoice.
    NotFound = 1,
    /// `max_in` is zero or negative.
    BadAmount = 2,
    /// The path names fewer than two tokens.
    BadPath = 3,
    /// The swap would take more than the payer allowed.
    MaxInExceeded = 4,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Register,
    Router,
}

/// The part of the exchange router that this contract calls.
#[contractclient(name = "RouterClient")]
pub trait Router {
    fn router_pair_for(env: Env, token_a: Address, token_b: Address) -> Address;
    fn router_get_amounts_in(env: Env, amount_out: i128, path: Vec<Address>) -> Vec<i128>;
    fn swap_tokens_for_exact_tokens(
        env: Env,
        amount_out: i128,
        amount_in_max: i128,
        path: Vec<Address>,
        to: Address,
        deadline: u64,
    ) -> Vec<i128>;
}

/// The register's payment function.
#[contractclient(name = "PayClient")]
pub trait Pay {
    fn pay(env: Env, payer: Address, key: BytesN<32>, amount: i128, token: Address) -> i128;
}

#[contractevent]
pub struct PaidLocal {
    #[topic]
    pub key: BytesN<32>,
    #[topic]
    pub payer: Address,
    /// The local token the payer gave.
    pub token_in: Address,
    pub spent: i128,
    /// The token the invoice is paid in.
    pub token_out: Address,
    pub paid: i128,
}

#[contract]
pub struct LocalPay;

#[contractimpl]
impl LocalPay {
    pub fn __constructor(env: Env, register: Address, router: Address) {
        let store = env.storage().instance();
        store.set(&Key::Register, &register);
        store.set(&Key::Router, &router);
    }

    /// Pays what is still owed on invoice `key` from the payer's tokens.
    ///
    /// `path` runs from the payer's token to the token the invoice is paid in,
    /// for example `[BRL token, USDC]`. The payer approves moving `max_in` of
    /// the first token; the rest comes back in the same transaction. Returns
    /// what the swap took and what the register accepted.
    pub fn pay_local(
        env: Env,
        payer: Address,
        key: BytesN<32>,
        path: Vec<Address>,
        max_in: i128,
        deadline: u64,
    ) -> Result<(i128, i128), Error> {
        payer.require_auth();
        if max_in <= 0 {
            return Err(Error::BadAmount);
        }
        if path.len() < 2 {
            return Err(Error::BadPath);
        }
        let reg = Self::register(env.clone());
        let r = register::invoice(&env, &reg, &key).ok_or(Error::NotFound)?;
        let token_in = path.first_unchecked();
        let token_out = path.last_unchecked();
        let me = env.current_contract_address();
        let due = r.owed - r.paid;

        let mut spent = 0;
        if due > 0 {
            let router = RouterClient::new(&env, &Self::router(env.clone()));
            spent = router.router_get_amounts_in(&due, &path).first_unchecked();
            if spent > max_in {
                return Err(Error::MaxInExceeded);
            }
            let input = TokenClient::new(&env, &token_in);
            input.transfer(&payer, &me, &max_in);
            let pair = router.router_pair_for(&token_in, &path.get_unchecked(1));
            // The router moves the input from this contract to the pair.
            allow(&env, &token_in, (me.clone(), pair, spent));
            router.swap_tokens_for_exact_tokens(&due, &max_in, &path, &me, &deadline);
            if max_in > spent {
                input.transfer(&me, &payer, &(max_in - spent));
            }
            // The register moves the payment from this contract to the owner.
            if let Some(owner) = r.owner {
                allow(&env, &token_out, (me.clone(), owner, due));
            }
        }
        // Nothing owed means nothing to swap: the register then refuses.
        let paid = PayClient::new(&env, &reg).pay(&me, &key, &due, &token_out);
        PaidLocal {
            key,
            payer,
            token_in,
            spent,
            token_out,
            paid,
        }
        .publish(&env);
        env.storage().instance().extend_ttl(BUMP_AT, BUMP_TO);
        Ok((spent, paid))
    }

    /// How much of `path`'s first token paying invoice `key` would take now.
    pub fn quote(env: Env, key: BytesN<32>, path: Vec<Address>) -> Result<i128, Error> {
        if path.len() < 2 {
            return Err(Error::BadPath);
        }
        let r =
            register::invoice(&env, &Self::register(env.clone()), &key).ok_or(Error::NotFound)?;
        let due = r.owed - r.paid;
        if due <= 0 {
            return Ok(0);
        }
        Ok(RouterClient::new(&env, &Self::router(env.clone()))
            .router_get_amounts_in(&due, &path)
            .first_unchecked())
    }

    pub fn register(env: Env) -> Address {
        env.storage().instance().get(&Key::Register).unwrap()
    }

    pub fn router(env: Env) -> Address {
        env.storage().instance().get(&Key::Router).unwrap()
    }
}

/// Lets a contract this one calls move `token` out of this contract with
/// `transfer(from, to, amount)`.
fn allow(env: &Env, token: &Address, args: (Address, Address, i128)) {
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: token.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: args.into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);
}
