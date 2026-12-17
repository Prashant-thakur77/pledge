//! A test exchange with the Soroswap router's interface and arithmetic: one
//! constant-product pool per pair, a 0.3% fee, and input amounts rounded up
//! as the Soroswap library rounds them. It holds the pool's reserves itself,
//! so the router and the pair are one contract here. TEST ONLY: the testnet
//! run uses the real Soroswap router.
#![allow(dead_code)]
use soroban_sdk::{contract, contracterror, contractimpl, token::TokenClient, Address, Env, Vec};

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum AmmError {
    InsufficientLiquidity = 302,
    InsufficientOutputAmount = 304,
    DeadlineExpired = 503,
    ExcessiveInputAmount = 508,
    InvalidPath = 514,
}

#[contract]
pub struct TestAmm;

/// Soroswap's `get_amount_in`.
pub fn amount_in(amount_out: i128, reserve_in: i128, reserve_out: i128) -> Result<i128, AmmError> {
    if amount_out <= 0 {
        return Err(AmmError::InsufficientOutputAmount);
    }
    if reserve_in <= 0 || reserve_out <= amount_out {
        return Err(AmmError::InsufficientLiquidity);
    }
    let numerator = reserve_in * amount_out * 1000;
    let denominator = (reserve_out - amount_out) * 997;
    Ok((numerator + denominator - 1) / denominator + 1)
}

fn reserve(env: &Env, token: &Address) -> i128 {
    TokenClient::new(env, token).balance(&env.current_contract_address())
}

#[contractimpl]
impl TestAmm {
    pub fn router_pair_for(env: Env, _token_a: Address, _token_b: Address) -> Address {
        env.current_contract_address()
    }

    pub fn router_get_amounts_in(
        env: Env,
        amount_out: i128,
        path: Vec<Address>,
    ) -> Result<Vec<i128>, AmmError> {
        if path.len() != 2 {
            return Err(AmmError::InvalidPath);
        }
        let (a, b) = (path.get_unchecked(0), path.get_unchecked(1));
        let input = amount_in(amount_out, reserve(&env, &a), reserve(&env, &b))?;
        Ok(Vec::from_array(&env, [input, amount_out]))
    }

    pub fn swap_tokens_for_exact_tokens(
        env: Env,
        amount_out: i128,
        amount_in_max: i128,
        path: Vec<Address>,
        to: Address,
        deadline: u64,
    ) -> Result<Vec<i128>, AmmError> {
        to.require_auth();
        if env.ledger().timestamp() >= deadline {
            return Err(AmmError::DeadlineExpired);
        }
        let amounts = Self::router_get_amounts_in(env.clone(), amount_out, path.clone())?;
        let input = amounts.get_unchecked(0);
        if input > amount_in_max {
            return Err(AmmError::ExcessiveInputAmount);
        }
        let me = env.current_contract_address();
        TokenClient::new(&env, &path.get_unchecked(0)).transfer(&to, &me, &input);
        TokenClient::new(&env, &path.get_unchecked(1)).transfer(&me, &to, &amount_out);
        Ok(amounts)
    }
}
