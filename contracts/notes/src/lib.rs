//! # Notes
//!
//! Turns a financed invoice into tradable notes. The financier who owns the
//! invoice calls [`issue`](Notes::issue): this contract deploys a note token
//! for the invoice, mints one note per unit still owed to the financier, and
//! hands the invoice to the note in the register, so every later repayment
//! goes to the note and its holders.
//!
//! The note's address comes from the invoice key, so an invoice can have only
//! one note, ever.
#![no_std]

use pledge_kit::register::{self, RegisterClient, Status};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN,
    ContractExecutable, Env,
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
    /// The caller does not own the invoice.
    NotOwner = 2,
    /// The invoice is not financed and open: unfinanced, disputed or closed.
    NotOpen = 3,
    /// The invoice already has a note.
    AlreadyIssued = 4,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Register,
    NoteWasm,
    Note(BytesN<32>),
}

#[contractevent]
pub struct Issued {
    #[topic]
    pub key: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub note: Address,
    pub supply: i128,
    pub token: Address,
}

#[contract]
pub struct Notes;

#[contractimpl]
impl Notes {
    /// `note_wasm` is the hash of the uploaded note contract.
    pub fn __constructor(env: Env, register: Address, note_wasm: BytesN<32>) {
        let store = env.storage().instance();
        store.set(&Key::Register, &register);
        store.set(&Key::NoteWasm, &note_wasm);
    }

    /// Issues notes for an invoice that `owner` financed and returns the
    /// note's address. The owner receives every note.
    pub fn issue(env: Env, owner: Address, key: BytesN<32>) -> Result<Address, Error> {
        owner.require_auth();
        if Self::note_of(env.clone(), key.clone()).is_some() {
            return Err(Error::AlreadyIssued);
        }
        let reg = Self::register(env.clone());
        let r = register::invoice(&env, &reg, &key).ok_or(Error::NotFound)?;
        if !matches!(r.status, Status::Pledged | Status::PartiallyPaid) {
            return Err(Error::NotOpen);
        }
        if r.owner.as_ref() != Some(&owner) {
            return Err(Error::NotOwner);
        }
        let token = r.token.ok_or(Error::NotOpen)?;
        let supply = r.owed - r.paid;

        let wasm: BytesN<32> = env.storage().instance().get(&Key::NoteWasm).unwrap();
        let note = env
            .deployer()
            .with_current_contract(key.clone())
            .deploy_contract(
                ContractExecutable::Wasm(wasm),
                (
                    reg.clone(),
                    key.clone(),
                    token.clone(),
                    supply,
                    owner.clone(),
                ),
            );
        let slot = Key::Note(key.clone());
        env.storage().persistent().set(&slot, &note);
        env.storage()
            .persistent()
            .extend_ttl(&slot, BUMP_AT, BUMP_TO);
        env.storage().instance().extend_ttl(BUMP_AT, BUMP_TO);

        RegisterClient::new(&env, &reg).transfer_pledge(&owner, &key, &note);
        Issued {
            key,
            owner,
            note: note.clone(),
            supply,
            token,
        }
        .publish(&env);
        Ok(note)
    }

    /// The note issued for an invoice, if any.
    pub fn note_of(env: Env, key: BytesN<32>) -> Option<Address> {
        env.storage().persistent().get(&Key::Note(key))
    }

    /// Where a note for `key` is or would be deployed.
    pub fn note_address(env: Env, key: BytesN<32>) -> Address {
        env.deployer().with_current_contract(key).deployed_address()
    }

    pub fn register(env: Env) -> Address {
        env.storage().instance().get(&Key::Register).unwrap()
    }
}
