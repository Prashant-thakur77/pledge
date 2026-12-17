//! A contract account for a program that pays for things on its own.
//!
//! Two ed25519 keys sign for it. The agent key is hot: the program holds it.
//! On its own it can only make token transfers from this account, in tokens the
//! policy names, to payees the policy names, up to a daily limit per token.
//! The owner key is cold. It can sign anything, including a new policy or a new
//! agent key.
//!
//! A day is a UTC calendar day: ledger time divided by 86,400 seconds. Spending
//! starts again from zero at midnight UTC.
#![no_std]
use soroban_sdk::{
    auth::{Context, ContractContext, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    symbol_short, Address, BytesN, Env, Map, MuxedAddress, TryFromVal, Vec,
};

pub const DAY: u64 = 86_400;

/// Keeps the account's data alive for about 30 days after each use.
const TTL_MIN: u32 = 17_280 * 15;
const TTL_MAX: u32 = 17_280 * 30;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Policy {
    /// The most the agent key may send of each token in one UTC day, in the
    /// token's smallest unit. Tokens not listed cannot be sent at all.
    pub limits: Map<Address, i128>,
    /// The only addresses the agent key may pay.
    pub payees: Vec<Address>,
}

/// One signature over the payload. This is also the shape a Stellar wallet
/// produces for an ordinary account, so standard tools can sign for it.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Signature {
    pub public_key: BytesN<32>,
    pub signature: BytesN<64>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Spent {
    /// Days since 1970-01-01 UTC.
    pub day: u64,
    pub amount: i128,
}

#[contracttype]
enum Key {
    Owner,
    Agent,
    Policy,
    Spent(Address),
}

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Error {
    NoSignature = 1,
    UnknownSigner = 2,
    DuplicateSigner = 3,
    /// The agent key may not authorise this call.
    NotAllowed = 4,
    UnknownToken = 5,
    UnknownPayee = 6,
    OverLimit = 7,
    BadAmount = 8,
    BadPolicy = 9,
    /// A transfer the agent signed is not from this account.
    NotFromAccount = 10,
}

#[contract]
pub struct AgentAccount;

#[contractimpl]
impl AgentAccount {
    pub fn __constructor(
        env: Env,
        owner: BytesN<32>,
        agent: BytesN<32>,
        policy: Policy,
    ) -> Result<(), Error> {
        if owner == agent {
            return Err(Error::BadPolicy);
        }
        check_policy(&policy)?;
        let s = env.storage().instance();
        s.set(&Key::Owner, &owner);
        s.set(&Key::Agent, &agent);
        s.set(&Key::Policy, &policy);
        bump(&env);
        Ok(())
    }

    /// Replaces the policy. Needs the owner key. Spending so far today still
    /// counts against the new limits.
    pub fn set_policy(env: Env, policy: Policy) -> Result<(), Error> {
        env.current_contract_address().require_auth();
        check_policy(&policy)?;
        env.storage().instance().set(&Key::Policy, &policy);
        bump(&env);
        Ok(())
    }

    /// Replaces the agent key, for example after it leaks. Needs the owner key.
    pub fn set_agent(env: Env, agent: BytesN<32>) -> Result<(), Error> {
        env.current_contract_address().require_auth();
        if agent == owner(&env) {
            return Err(Error::BadPolicy);
        }
        env.storage().instance().set(&Key::Agent, &agent);
        bump(&env);
        Ok(())
    }

    pub fn policy(env: Env) -> Policy {
        policy(&env)
    }

    pub fn owner(env: Env) -> BytesN<32> {
        owner(&env)
    }

    pub fn agent(env: Env) -> BytesN<32> {
        agent(&env)
    }

    /// What the agent key has sent of `token` since midnight UTC.
    pub fn spent_today(env: Env, token: Address) -> i128 {
        spent_today(&env, &token)
    }

    /// What the agent key may still send of `token` before midnight UTC.
    pub fn remaining(env: Env, token: Address) -> i128 {
        let limit = policy(&env).limits.get(token.clone()).unwrap_or(0);
        (limit - spent_today(&env, &token)).max(0)
    }
}

#[contractimpl]
impl CustomAccountInterface for AgentAccount {
    type Signature = Vec<Signature>;
    type Error = Error;

    fn __check_auth(
        env: Env,
        payload: Hash<32>,
        signatures: Vec<Signature>,
        contexts: Vec<Context>,
    ) -> Result<(), Error> {
        if signatures.is_empty() {
            return Err(Error::NoSignature);
        }
        let (owner, agent) = (owner(&env), agent(&env));
        let (mut by_owner, mut by_agent) = (false, false);
        let payload = payload.to_bytes().into();
        for s in signatures.iter() {
            let seen = if s.public_key == owner {
                &mut by_owner
            } else if s.public_key == agent {
                &mut by_agent
            } else {
                return Err(Error::UnknownSigner);
            };
            if *seen {
                return Err(Error::DuplicateSigner);
            }
            *seen = true;
            // Panics, and so refuses, when the signature is wrong.
            env.crypto()
                .ed25519_verify(&s.public_key, &payload, &s.signature);
        }
        bump(&env);
        if by_owner {
            return Ok(());
        }

        // Signed by the agent alone: every call must be an allowed payment.
        let policy = policy(&env);
        let mut wanted: Map<Address, i128> = Map::new(&env);
        for context in contexts.iter() {
            let Context::Contract(call) = context else {
                return Err(Error::NotAllowed);
            };
            let (token, amount) = payment(&env, &policy, &call)?;
            let sum = wanted.get(token.clone()).unwrap_or(0);
            wanted.set(token, sum.checked_add(amount).ok_or(Error::OverLimit)?);
        }
        let today = env.ledger().timestamp() / DAY;
        for (token, amount) in wanted.iter() {
            let limit = policy.limits.get(token.clone()).unwrap_or(0);
            let total = spent_today(&env, &token)
                .checked_add(amount)
                .ok_or(Error::OverLimit)?;
            if total > limit {
                return Err(Error::OverLimit);
            }
            let spent = Spent {
                day: today,
                amount: total,
            };
            env.storage().instance().set(&Key::Spent(token), &spent);
        }
        Ok(())
    }
}

/// Reads an agent-signed call as `transfer(this account, payee, amount)` on a
/// token in the policy, or refuses it.
fn payment(env: &Env, policy: &Policy, call: &ContractContext) -> Result<(Address, i128), Error> {
    if call.fn_name != symbol_short!("transfer") || call.args.len() != 3 {
        return Err(Error::NotAllowed);
    }
    if !policy.limits.contains_key(call.contract.clone()) {
        return Err(Error::UnknownToken);
    }
    let arg = |i| call.args.get(i).ok_or(Error::NotAllowed);
    let from = Address::try_from_val(env, &arg(0)?).map_err(|_| Error::NotAllowed)?;
    // A muxed payee is the same account with a memo-like id.
    let to = MuxedAddress::try_from_val(env, &arg(1)?).map_err(|_| Error::NotAllowed)?;
    let amount = i128::try_from_val(env, &arg(2)?).map_err(|_| Error::NotAllowed)?;
    if from != env.current_contract_address() {
        return Err(Error::NotFromAccount);
    }
    if !policy.payees.contains(to.address()) {
        return Err(Error::UnknownPayee);
    }
    if amount <= 0 {
        return Err(Error::BadAmount);
    }
    Ok((call.contract.clone(), amount))
}

fn check_policy(p: &Policy) -> Result<(), Error> {
    if p.limits.values().iter().any(|l| l < 0) {
        return Err(Error::BadPolicy);
    }
    Ok(())
}

fn spent_today(env: &Env, token: &Address) -> i128 {
    let today = env.ledger().timestamp() / DAY;
    match env
        .storage()
        .instance()
        .get::<_, Spent>(&Key::Spent(token.clone()))
    {
        Some(s) if s.day == today => s.amount,
        _ => 0,
    }
}

fn policy(env: &Env) -> Policy {
    env.storage().instance().get(&Key::Policy).unwrap()
}

fn owner(env: &Env) -> BytesN<32> {
    env.storage().instance().get(&Key::Owner).unwrap()
}

fn agent(env: &Env) -> BytesN<32> {
    env.storage().instance().get(&Key::Agent).unwrap()
}

fn bump(env: &Env) {
    env.storage().instance().extend_ttl(TTL_MIN, TTL_MAX);
}
