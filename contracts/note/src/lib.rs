//! # Receivable note
//!
//! A token for one financed invoice. The register pays every repayment of the
//! invoice to this contract, and each note is a claim on an equal part of
//! that money. One note stands for one unit of the payment token still owed,
//! so a fully paid invoice redeems at par.
//!
//! Notes can be redeemed once no more money will come: the invoice is paid,
//! released or cancelled in the register, or it is more than 30 days past
//! due. Each redemption pays `amount * cash / supply` from the money on hand,
//! which gives every holder the same share whatever order they redeem in.
//!
//! While a late invoice is still open, a redemption gives up what the buyer
//! may pay later, so the last note cannot be redeemed: without it, that money
//! would belong to nobody. A redemption that would pay nothing is refused.
//! Whoever holds the last note gets all of what is paid later, even if it is
//! the buyer. To share in late payments, keep the notes until the invoice is
//! closed.
#![no_std]

use pledge_kit::{
    register::{self, Status},
    token as ledger,
};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient,
    token::TokenInterface, Address, BytesN, Env, MuxedAddress, String,
};

const DAY: u64 = 86_400;
/// How long after the due date holders wait before they may give up on the
/// rest of the debt.
pub const GRACE: u64 = 30 * DAY;
const DECIMALS: u32 = 7;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The invoice is still open and not 30 days past due, or this is the last
    /// note of an open invoice.
    NotRedeemable = 1,
    /// Zero or negative.
    BadAmount = 2,
    InsufficientBalance = 3,
    /// There is no money to pay out.
    NothingToPay = 4,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Register,
    Invoice,
    Token,
    Name,
}

#[contractevent]
pub struct Redeemed {
    #[topic]
    pub holder: Address,
    pub amount: i128,
    pub paid: i128,
}

#[contract]
pub struct Note;

#[contractimpl]
impl Note {
    /// Mints `supply` notes to `to`. `token` is the invoice's payment token.
    pub fn __constructor(
        env: Env,
        register: Address,
        key: BytesN<32>,
        token: Address,
        supply: i128,
        to: Address,
    ) {
        if supply <= 0 {
            soroban_sdk::panic_with_error!(&env, Error::BadAmount);
        }
        let store = env.storage().instance();
        store.set(&Key::Register, &register);
        store.set(&Key::Invoice, &key);
        store.set(&Key::Token, &token);
        store.set(&Key::Name, &name(&env, &key));
        ledger::mint(&env, &to, supply);
    }

    /// The register key of the invoice behind these notes.
    pub fn invoice(env: Env) -> BytesN<32> {
        get(&env, Key::Invoice)
    }

    /// Money on hand, notes outstanding, and the invoice's status.
    pub fn backing(env: Env) -> (i128, i128, Status) {
        let status = invoice(&env).status;
        (cash(&env), ledger::supply(&env), status)
    }

    /// Burns `amount` of the holder's notes and pays their share of the money
    /// on hand. Returns what was paid.
    pub fn redeem(env: Env, holder: Address, amount: i128) -> Result<i128, Error> {
        holder.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        if ledger::balance(&env, &holder) < amount {
            return Err(Error::InsufficientBalance);
        }
        let r = invoice(&env);
        let late = env.ledger().timestamp() > r.due.saturating_add(GRACE);
        if !(r.status.is_closed() || late) {
            return Err(Error::NotRedeemable);
        }
        let cash = cash(&env);
        let supply = ledger::supply(&env);
        if amount == supply && !r.status.is_closed() {
            return Err(Error::NotRedeemable);
        }
        let paid = amount.checked_mul(cash).expect("overflow") / supply;
        if paid == 0 {
            return Err(Error::NothingToPay);
        }
        ledger::burn_unchecked(&env, &holder, amount);
        token(&env).transfer(&env.current_contract_address(), &holder, &paid);
        Redeemed {
            holder,
            amount,
            paid,
        }
        .publish(&env);
        ledger::bump_instance(&env);
        Ok(paid)
    }
}

#[contractimpl]
impl TokenInterface for Note {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        ledger::allowance(&env, &from, &spender)
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        ledger::approve(&env, &from, &spender, amount, live_until_ledger);
        ledger::bump_instance(&env);
    }

    fn balance(env: Env, id: Address) -> i128 {
        ledger::balance(&env, &id)
    }

    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        ledger::transfer(&env, &from, &to, amount);
        ledger::bump_instance(&env);
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        ledger::transfer_from(&env, &spender, &from, &to, amount);
        ledger::bump_instance(&env);
    }

    fn burn(env: Env, from: Address, amount: i128) {
        ledger::burn(&env, &from, amount);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        ledger::burn_from(&env, &spender, &from, amount);
    }

    fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    fn name(env: Env) -> String {
        get(&env, Key::Name)
    }

    fn symbol(env: Env) -> String {
        String::from_str(&env, "PNOTE")
    }
}

fn get<V: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: Key) -> V {
    env.storage().instance().get(&key).unwrap()
}

fn invoice(env: &Env) -> register::Invoice {
    let key: BytesN<32> = get(env, Key::Invoice);
    register::invoice(env, &get(env, Key::Register), &key).expect("invoice not in register")
}

fn token(env: &Env) -> TokenClient<'_> {
    TokenClient::new(env, &get(env, Key::Token))
}

fn cash(env: &Env) -> i128 {
    token(env).balance(&env.current_contract_address())
}

/// "Invoice note " and the first four bytes of the key in hex.
fn name(env: &Env, key: &BytesN<32>) -> String {
    const PREFIX: &[u8] = b"Invoice note ";
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut buf = [0u8; PREFIX.len() + 8];
    buf[..PREFIX.len()].copy_from_slice(PREFIX);
    for (i, b) in key.to_array()[..4].iter().enumerate() {
        buf[PREFIX.len() + 2 * i] = HEX[(b >> 4) as usize];
        buf[PREFIX.len() + 2 * i + 1] = HEX[(b & 15) as usize];
    }
    String::from_bytes(env, &buf)
}
