//! Brazil: the 44-character access key (*chave de acesso*) of an NF-e.
//!
//! The key proves that the number is well formed and names its issuer. The
//! amount and buyer are the seller's statement: the XML signature that covers
//! them is not checked here.
use super::{digits, id_hash, tagged_hash, unix_date};
use crate::{
    errors::Error,
    types::{Config, Derived, Jurisdiction, Level, NfeClaim},
};
use soroban_sdk::{symbol_short, Env};

const LEN: usize = 44;
/// IBGE codes of the 27 federative units.
const STATES: [u32; 27] = [
    11, 12, 13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32, 33, 35, 41, 42, 43, 50,
    51, 52, 53,
];

pub fn derive(env: &Env, config: &Config, claim: &NfeClaim) -> Result<Derived, Error> {
    let mut chave = [0u8; LEN];
    if claim.chave.len() as usize != LEN {
        return Err(Error::BadChave);
    }
    claim.chave.copy_into_slice(&mut chave);
    let issued = check(&chave)?;
    Ok(Derived {
        key: tagged_hash(env, b"BR:", &[&claim.chave]),
        level: Level::IssuerSigned,
        jurisdiction: Jurisdiction::Brazil,
        seller_ref: Some(id_hash(env, config, &chave[6..20])),
        buyer_ref: claim.buyer_ref.clone(),
        face: claim.face,
        currency: symbol_short!("BRL"),
        issued,
        evidence: env.crypto().sha256(&claim.chave).into(),
        test_key: false,
    })
}

/// Validates an access key and returns the start of its month of issue.
///
/// Layout: state 2, year and month 4, issuer 14, model 2, series 3, number 9,
/// emission type 1, random code 8, check digit 1. Since July 2026 the first
/// twelve characters of the issuer may be capital letters.
fn check(c: &[u8; LEN]) -> Result<u64, Error> {
    let number = |from: usize, to: usize| digits(&c[from..to]).ok_or(Error::BadChave);
    let plain =
        |i: usize, b: &u8| b.is_ascii_digit() || (6..18).contains(&i) && b.is_ascii_uppercase();
    if !c.iter().enumerate().all(|(i, b)| plain(i, b))
        || !STATES.contains(&number(0, 2)?)
        || number(20, 22)? != 55
        || number(25, 34)? == 0
    {
        return Err(Error::BadChave);
    }
    let issued = unix_date(2000 + number(2, 4)?, number(4, 6)?, 1).ok_or(Error::BadChave)?;
    // Modulo 11 with weights 2 to 9, repeating from the right. A letter is
    // worth its ASCII code less that of '0', so 'A' is 17.
    let sum: u32 = c[..LEN - 1]
        .iter()
        .rev()
        .zip((2..=9).cycle())
        .map(|(d, w)| (d - b'0') as u32 * w)
        .sum();
    let expected = match sum % 11 {
        0 | 1 => 0,
        r => 11 - r,
    };
    if number(LEN - 1, LEN)? != expected {
        return Err(Error::BadCheckDigit);
    }
    Ok(issued)
}
