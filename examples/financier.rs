use soroban_sdk::{
    contract, contractclient, contractimpl, symbol_short, token::TokenClient, Address, BytesN, Env,
    Map, Symbol, TryFromVal, Val,
};

/// The two functions of the register that you call.
#[contractclient(name = "RegisterClient")]
pub trait Register {
    fn record(env: Env, key: BytesN<32>) -> Option<Map<Symbol, Val>>;
    fn lock(
        env: Env,
        caller: Address,
        key: BytesN<32>,
        owner: Address,
        advance: i128,
        token: Address,
        min_level: u32,
    ) -> Map<Symbol, Val>;
}

#[contract]
pub struct Financier;

#[contractimpl]
impl Financier {
    /// `manager` decides what to buy. The register is fixed here, because
    /// whoever could choose it could also invent the answer.
    pub fn __constructor(env: Env, manager: Address, register: Address) {
        let store = env.storage().instance();
        store.set(&symbol_short!("manager"), &manager);
        store.set(&symbol_short!("register"), &register);
    }

    /// Buys an invoice that the seller has offered to this contract.
    pub fn buy(env: Env, key: BytesN<32>, advance: i128, token: Address) {
        let store = env.storage().instance();
        let manager: Address = store.get(&symbol_short!("manager")).unwrap();
        manager.require_auth();
        let register: Address = store.get(&symbol_short!("register")).unwrap();
        let register = RegisterClient::new(&env, &register);
        let me = env.current_contract_address();

        // Stops the whole transaction if the invoice is taken, unknown,
        // disputed, or not signed by a government (3).
        register.lock(&me, &key, &me, &advance, &token, &3);

        // Pay the seller in the record, never an address that a caller gives you.
        let record = register.record(&key).unwrap();
        let seller = record.get(symbol_short!("seller")).unwrap();
        let seller = Address::try_from_val(&env, &seller).unwrap();
        TokenClient::new(&env, &token).transfer(&me, &seller, &advance);
    }
}
