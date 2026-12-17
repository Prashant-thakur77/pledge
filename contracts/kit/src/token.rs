//! Balances, allowances and events of a SEP-41 token. A contract calls these
//! from its own `TokenInterface` functions; storage belongs to that contract.

use soroban_sdk::{
    contracterror, contractevent, contracttype, panic_with_error, Address, Env, MuxedAddress,
};

const DAY: u32 = 17_280;
const BALANCE_BUMP: u32 = 30 * DAY;
const BALANCE_THRESHOLD: u32 = BALANCE_BUMP - DAY;
pub const INSTANCE_BUMP: u32 = 30 * DAY;
pub const INSTANCE_THRESHOLD: u32 = INSTANCE_BUMP - DAY;

/// Codes start at 100 so they never clash with a contract's own errors.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum TokenError {
    NegativeAmount = 100,
    InsufficientBalance = 101,
    InsufficientAllowance = 102,
    /// An allowance must last until a ledger that has not passed.
    BadExpiration = 103,
}

#[contracttype]
#[derive(Clone)]
enum Slot {
    Balance(Address),
    Allowance(Address, Address),
    Supply,
}

#[contracttype]
#[derive(Clone)]
struct Allowance {
    amount: i128,
    live_until_ledger: u32,
}

#[contractevent(topics = ["approve"], data_format = "vec")]
struct Approve {
    #[topic]
    from: Address,
    #[topic]
    spender: Address,
    amount: i128,
    live_until_ledger: u32,
}

#[contractevent(topics = ["transfer"], data_format = "single-value")]
struct Transfer {
    #[topic]
    from: Address,
    #[topic]
    to: Address,
    amount: i128,
}

#[contractevent(topics = ["transfer"], data_format = "map")]
struct TransferMuxed {
    #[topic]
    from: Address,
    #[topic]
    to: Address,
    to_muxed_id: Option<u64>,
    amount: i128,
}

#[contractevent(topics = ["mint"], data_format = "single-value")]
struct Mint {
    #[topic]
    to: Address,
    amount: i128,
}

#[contractevent(topics = ["burn"], data_format = "single-value")]
struct Burn {
    #[topic]
    from: Address,
    amount: i128,
}

pub fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
}

fn check_amount(env: &Env, amount: i128) {
    if amount < 0 {
        panic_with_error!(env, TokenError::NegativeAmount);
    }
}

pub fn balance(env: &Env, id: &Address) -> i128 {
    let key = Slot::Balance(id.clone());
    let store = env.storage().persistent();
    match store.get::<_, i128>(&key) {
        Some(b) => {
            store.extend_ttl(&key, BALANCE_THRESHOLD, BALANCE_BUMP);
            b
        }
        None => 0,
    }
}

fn set_balance(env: &Env, id: &Address, amount: i128) {
    let key = Slot::Balance(id.clone());
    let store = env.storage().persistent();
    store.set(&key, &amount);
    store.extend_ttl(&key, BALANCE_THRESHOLD, BALANCE_BUMP);
}

fn take(env: &Env, from: &Address, amount: i128) {
    let b = balance(env, from);
    if b < amount {
        panic_with_error!(env, TokenError::InsufficientBalance);
    }
    set_balance(env, from, b - amount);
}

fn give(env: &Env, to: &Address, amount: i128) {
    let b = balance(env, to);
    set_balance(env, to, b.checked_add(amount).expect("overflow"));
}

/// Units in existence: minted and not yet burned.
pub fn supply(env: &Env) -> i128 {
    env.storage().instance().get(&Slot::Supply).unwrap_or(0)
}

fn set_supply(env: &Env, amount: i128) {
    env.storage().instance().set(&Slot::Supply, &amount);
}

pub fn allowance(env: &Env, from: &Address, spender: &Address) -> i128 {
    let key = Slot::Allowance(from.clone(), spender.clone());
    match env.storage().temporary().get::<_, Allowance>(&key) {
        Some(a) if a.live_until_ledger >= env.ledger().sequence() => a.amount,
        _ => 0,
    }
}

pub fn approve(env: &Env, from: &Address, spender: &Address, amount: i128, live_until: u32) {
    from.require_auth();
    check_amount(env, amount);
    let now = env.ledger().sequence();
    if amount > 0 && live_until < now {
        panic_with_error!(env, TokenError::BadExpiration);
    }
    let key = Slot::Allowance(from.clone(), spender.clone());
    let store = env.storage().temporary();
    store.set(
        &key,
        &Allowance {
            amount,
            live_until_ledger: live_until,
        },
    );
    if amount > 0 {
        let ttl = live_until - now;
        store.extend_ttl(&key, ttl, ttl);
    }
    Approve {
        from: from.clone(),
        spender: spender.clone(),
        amount,
        live_until_ledger: live_until,
    }
    .publish(env);
}

fn spend_allowance(env: &Env, from: &Address, spender: &Address, amount: i128) {
    let key = Slot::Allowance(from.clone(), spender.clone());
    let store = env.storage().temporary();
    let Some(mut a) = store.get::<_, Allowance>(&key) else {
        if amount > 0 {
            panic_with_error!(env, TokenError::InsufficientAllowance);
        }
        return;
    };
    let live = a.live_until_ledger >= env.ledger().sequence();
    let available = if live { a.amount } else { 0 };
    if available < amount {
        panic_with_error!(env, TokenError::InsufficientAllowance);
    }
    if amount > 0 {
        a.amount -= amount;
        store.set(&key, &a);
    }
}

pub fn transfer(env: &Env, from: &Address, to: &MuxedAddress, amount: i128) {
    from.require_auth();
    check_amount(env, amount);
    let dest = to.address();
    take(env, from, amount);
    give(env, &dest, amount);
    match to.id() {
        Some(id) => TransferMuxed {
            from: from.clone(),
            to: dest,
            to_muxed_id: Some(id),
            amount,
        }
        .publish(env),
        None => Transfer {
            from: from.clone(),
            to: dest,
            amount,
        }
        .publish(env),
    }
}

pub fn transfer_from(env: &Env, spender: &Address, from: &Address, to: &Address, amount: i128) {
    spender.require_auth();
    check_amount(env, amount);
    spend_allowance(env, from, spender, amount);
    take(env, from, amount);
    give(env, to, amount);
    Transfer {
        from: from.clone(),
        to: to.clone(),
        amount,
    }
    .publish(env);
}

/// Burns without checking authorisation; callers check it.
pub fn burn_unchecked(env: &Env, from: &Address, amount: i128) {
    check_amount(env, amount);
    take(env, from, amount);
    set_supply(env, supply(env) - amount);
    Burn {
        from: from.clone(),
        amount,
    }
    .publish(env);
}

pub fn burn(env: &Env, from: &Address, amount: i128) {
    from.require_auth();
    burn_unchecked(env, from, amount);
}

pub fn burn_from(env: &Env, spender: &Address, from: &Address, amount: i128) {
    spender.require_auth();
    check_amount(env, amount);
    spend_allowance(env, from, spender, amount);
    burn_unchecked(env, from, amount);
}

/// Mints without checking authorisation; callers check it.
pub fn mint(env: &Env, to: &Address, amount: i128) {
    check_amount(env, amount);
    give(env, to, amount);
    set_supply(env, supply(env).checked_add(amount).expect("overflow"));
    Mint {
        to: to.clone(),
        amount,
    }
    .publish(env);
}
