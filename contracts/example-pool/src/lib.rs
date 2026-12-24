#![no_std]
//! EXAMPLE: a lending pool with its own money and its own rules. It shows how
//! another contract uses the register. It knows the register only by the two
//! functions below and shares no code with it.

use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, symbol_short, token::TokenClient,
    Address, BytesN, Env, Map, Symbol, TryFromVal, Val,
};

/// The part of the register that a financing contract needs.
#[contractclient(name = "RegisterClient")]
pub trait Register {
    /// Takes the invoice for `owner`, or stops the whole transaction.
    /// `caller` is the contract that pays, and the seller's offer must name it.
    fn lock(
        env: Env,
        caller: Address,
        key: BytesN<32>,
        owner: Address,
        advance: i128,
        token: Address,
        min_level: u32,
    ) -> Map<Symbol, Val>;
    fn record(env: Env, key: BytesN<32>) -> Option<Map<Symbol, Val>>;
}

/// Signed by a government, or by the TEST key that stands in for one on testnet. A real pool also refuses `test_key`.
const MIN_LEVEL: u32 = 3;

#[contracttype]
enum Key {
    Manager,
    Register,
    Token,
}

#[contract]
pub struct ExamplePool;

#[contractimpl]
impl ExamplePool {
    pub fn __constructor(env: Env, manager: Address, register: Address, token: Address) {
        let store = env.storage().instance();
        store.set(&Key::Manager, &manager);
        store.set(&Key::Register, &register);
        store.set(&Key::Token, &token);
    }

    /// Advances money against an invoice and returns who received it.
    pub fn finance(env: Env, key: BytesN<32>, advance: i128) -> Address {
        address(&env, Key::Manager).require_auth();
        let pool = env.current_contract_address();
        let token = address(&env, Key::Token);
        let register = RegisterClient::new(&env, &address(&env, Key::Register));

        // Fails if anyone else has the invoice, and then nothing below happens.
        register.lock(&pool, &key, &pool, &advance, &token, &MIN_LEVEL);
        // Pays the seller that the register names, not one that a caller names.
        let record = register.record(&key).unwrap();
        let seller = record.get(symbol_short!("seller")).unwrap();
        let seller = Address::try_from_val(&env, &seller).unwrap();
        TokenClient::new(&env, &token).transfer(&pool, &seller, &advance);
        seller
    }

    /// Buyers pay the pool through the register, so repayments arrive here.
    pub fn withdraw(env: Env, to: Address, amount: i128) {
        address(&env, Key::Manager).require_auth();
        let token = TokenClient::new(&env, &address(&env, Key::Token));
        token.transfer(&env.current_contract_address(), &to, &amount);
    }
}

fn address(env: &Env, key: Key) -> Address {
    env.storage().instance().get(&key).unwrap()
}
