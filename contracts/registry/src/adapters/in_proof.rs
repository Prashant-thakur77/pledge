//! India, privately: a zero-knowledge proof about the signed QR code in place
//! of the QR code. The circuit is in `circuits/private-invoice`.
//!
//! The proof stands for the checks that [`super::in_irn`] makes itself: the
//! government's signature, the document type and where each value comes from.
//! The rules about dates and amounts stay here, on the values it shows.
use super::{in_irn, unnamed};
use crate::{
    errors::Error,
    storage,
    types::{Derived, GovKey, Jurisdiction, Level, ProofClaim},
};
use pledge_crypto::json_min::{self, Value};
use soroban_sdk::{symbol_short, Bytes, Env};
use ultrahonk_soroban_verifier::{Flavour, UltraHonkVerifier};

/// Fixes the circuit. A proof for any other circuit fails.
const VERIFICATION_KEY: &[u8] = include_bytes!("../../../../circuits/private-invoice/vk");
/// Longest `TotInvVal` and exact length of `IrnDt`, as in the circuit.
const TOTAL: usize = 20;
const ISSUED: usize = 19;

/// The circuit counts the modulus in limbs of 120 bits.
const LIMB: usize = 15;
const LIMBS: usize = 18;
const FIELD: usize = 32;
/// The limbs, two halves of three hashes, the amount and the time.
const INPUTS: usize = LIMBS + 3 * 2 + 2;

pub fn derive(env: &Env, claim: &ProofClaim) -> Result<Derived, Error> {
    let key = storage::gov_key(env, &claim.kid).ok_or(Error::UnknownKid)?;
    let (mut total, mut issued) = ([0u8; TOTAL], [0u8; ISSUED]);
    let total = text(&claim.total, &mut total)?;
    let issued = text(&claim.issued, &mut issued)?;
    let face = json_min::minor_units(Value::Num(total))?;
    let issued_at = in_irn::issued_at(env, &key, issued)?;

    let inputs = public_inputs(env, &key, claim, total, issued);
    UltraHonkVerifier::new(env, Flavour::Zk, &Bytes::from_slice(env, VERIFICATION_KEY))
        .map_err(|_| Error::BadProof)?
        .verify(&claim.proof, &inputs)
        .map_err(|_| Error::BadProof)?;

    Ok(Derived {
        key: claim.key.clone(),
        level: Level::GovSigned,
        jurisdiction: Jurisdiction::India,
        seller_ref: Some(claim.seller_ref.clone()),
        buyer_ref: unnamed(env, claim.buyer_ref.clone()),
        face,
        currency: symbol_short!("INR"),
        issued: issued_at,
        evidence: env.crypto().sha256(&claim.proof).into(),
        test_key: key.test,
    })
}

fn text<'a>(from: &Bytes, buf: &'a mut [u8]) -> Result<&'a [u8], Error> {
    let to = buf
        .get_mut(..from.len() as usize)
        .ok_or(Error::BadDocument)?;
    from.copy_into_slice(to);
    Ok(to)
}

/// The circuit's public inputs in order, each a big-endian number of 32 bytes.
/// Both texts are free of zero bytes by now, so no two texts give one number.
fn public_inputs(
    env: &Env,
    key: &GovKey,
    claim: &ProofClaim,
    total: &[u8],
    issued: &[u8],
) -> Bytes {
    let mut out = [0u8; INPUTS * FIELD];
    let mut fields = out.as_chunks_mut::<FIELD>().0.iter_mut();
    let mut put = |bytes: &[u8]| {
        if let Some(field) = fields.next() {
            field[FIELD - bytes.len()..].copy_from_slice(bytes);
        }
    };
    key.modulus.to_array().rchunks(LIMB).for_each(&mut put);
    for hash in [&claim.key, &claim.seller_ref, &claim.buyer_ref] {
        let hash: [u8; 32] = hash.to_array();
        let (high, low) = hash.split_at(FIELD / 2);
        put(high);
        put(low);
    }
    put(total);
    put(issued);
    Bytes::from_slice(env, &out)
}
