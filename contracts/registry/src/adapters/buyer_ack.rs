//! Any market: the buyer signs for the debt with their own account.
use super::tagged_hash;
use crate::types::{AckClaim, Derived, Jurisdiction, Level};
use soroban_sdk::{xdr::ToXdr, Address, BytesN, Env};

/// The caller must have authenticated `buyer` over the whole claim.
pub fn derive(env: &Env, buyer: &Address, claim: &AckClaim) -> Derived {
    let buyer_xdr = buyer.to_xdr(env);
    Derived {
        key: tagged_hash(env, b"ACK:", &[&buyer_xdr, claim.invoice_ref.as_ref()]),
        level: Level::BuyerAcked,
        jurisdiction: Jurisdiction::Any,
        seller_ref: None,
        buyer_ref: account_ref(env, buyer),
        face: claim.face,
        currency: claim.currency.clone(),
        issued: env.ledger().timestamp(),
        evidence: env.crypto().sha256(&claim.clone().to_xdr(env)).into(),
        test_key: false,
    }
}

pub fn account_ref(env: &Env, account: &Address) -> BytesN<32> {
    tagged_hash(env, b"ACCOUNT:", &[&account.to_xdr(env)])
}
