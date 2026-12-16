//! Last resort: a commitment with nothing behind it but the seller's word.
use super::tagged_hash;
use crate::types::{Derived, Jurisdiction, Level, PlainClaim};
use soroban_sdk::{xdr::ToXdr, Address, Env};

pub fn derive(env: &Env, seller: &Address, claim: &PlainClaim) -> Derived {
    Derived {
        key: tagged_hash(
            env,
            b"U:",
            &[&seller.to_xdr(env), claim.commitment.as_ref()],
        ),
        level: Level::Unverified,
        jurisdiction: Jurisdiction::Any,
        seller_ref: None,
        buyer_ref: claim.buyer_ref.clone(),
        face: claim.face,
        currency: claim.currency.clone(),
        issued: env.ledger().timestamp(),
        evidence: claim.commitment.clone(),
        test_key: false,
    }
}
