//! A contract account whose one signer is a post-quantum ML-DSA-44 key
//! (NIST FIPS 204, security category 2).
//!
//! The account stores the 1,312-byte public key. To approve anything, the
//! holder signs the 32-byte payload the network asks every account to sign,
//! with an empty context string, and sends the 2,420-byte signature. The
//! contract checks it with the network's own ML-DSA-44 verifier.
#![no_std]
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    Bytes, BytesN, Env, Vec,
};

pub const PUBLIC_KEY_LEN: usize = 1312;
pub const SIGNATURE_LEN: usize = 2420;

/// Keeps the account's data alive for about 30 days after each use.
const TTL_MIN: u32 = 17_280 * 15;
const TTL_MAX: u32 = 17_280 * 30;

#[contracttype]
enum Key {
    PublicKey,
}

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Error {
    /// The new key is the key already in use.
    SameKey = 1,
}

#[contract]
pub struct PqAccount;

#[contractimpl]
impl PqAccount {
    pub fn __constructor(env: Env, public_key: BytesN<PUBLIC_KEY_LEN>) {
        save(&env, &public_key);
    }

    pub fn public_key(env: Env) -> BytesN<PUBLIC_KEY_LEN> {
        load(&env)
    }

    /// Replaces the key. Needs a signature by the current key.
    pub fn rotate(env: Env, public_key: BytesN<PUBLIC_KEY_LEN>) -> Result<(), Error> {
        env.current_contract_address().require_auth();
        if public_key == load(&env) {
            return Err(Error::SameKey);
        }
        save(&env, &public_key);
        Ok(())
    }
}

#[contractimpl]
impl CustomAccountInterface for PqAccount {
    type Signature = BytesN<SIGNATURE_LEN>;
    type Error = Error;

    /// Any call is allowed when the signature is good. A bad signature panics
    /// inside the verifier, which refuses the whole transaction.
    fn __check_auth(
        env: Env,
        payload: Hash<32>,
        signature: BytesN<SIGNATURE_LEN>,
        _contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let message: Bytes = payload.into();
        env.crypto()
            .ml_dsa_44_verify(&load(&env), &message, &signature, &Bytes::new(&env));
        env.storage().instance().extend_ttl(TTL_MIN, TTL_MAX);
        Ok(())
    }
}

fn save(env: &Env, key: &BytesN<PUBLIC_KEY_LEN>) {
    env.storage().instance().set(&Key::PublicKey, key);
    env.storage().instance().extend_ttl(TTL_MIN, TTL_MAX);
}

fn load(env: &Env) -> BytesN<PUBLIC_KEY_LEN> {
    env.storage().instance().get(&Key::PublicKey).unwrap()
}
