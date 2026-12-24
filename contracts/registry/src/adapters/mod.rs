//! Each adapter turns one kind of evidence into the same [`Derived`] facts.
pub mod br_nfe;
pub mod buyer_ack;
pub mod in_irn;
pub mod in_proof;
pub mod unverified;

use crate::{
    errors::Error,
    types::{Config, Derived, Evidence},
};
use soroban_sdk::{Address, Bytes, BytesN, Env};

pub fn derive(
    env: &Env,
    config: &Config,
    seller: &Address,
    evidence: &Evidence,
) -> Result<Derived, Error> {
    match evidence {
        Evidence::IndiaQr(jws) => in_irn::derive(env, config, jws),
        Evidence::BrazilNfe(claim) => br_nfe::derive(env, config, claim),
        Evidence::Unverified(claim) => Ok(unverified::derive(env, seller, claim)),
        Evidence::IndiaProof(claim) => in_proof::derive(env, claim),
    }
}

/// `sha256(salt || id)`. The salt is public, so this keeps identifiers out of
/// plain sight but does not stop someone who tries every possible identifier.
pub fn id_hash(env: &Env, config: &Config, id: &[u8]) -> BytesN<32> {
    let mut b = Bytes::from(&config.id_salt);
    b.extend_from_slice(id);
    env.crypto().sha256(&b).into()
}

/// Marks the reference of a buyer that nobody can look up, by eight zero bytes
/// in front. A hash starts like that once in 2^64, so contracts and people can
/// tell such a buyer from one that merely has no record yet.
fn unnamed(env: &Env, hash: BytesN<32>) -> BytesN<32> {
    let mut hash: [u8; 32] = hash.to_array();
    hash[..8].fill(0);
    BytesN::from_array(env, &hash)
}

fn tagged_hash(env: &Env, tag: &[u8], parts: &[&Bytes]) -> BytesN<32> {
    let mut b = Bytes::from_slice(env, tag);
    for p in parts {
        b.append(p);
    }
    env.crypto().sha256(&b).into()
}

/// Unix time of midnight UTC on a proleptic Gregorian date.
fn unix_date(year: u32, month: u32, day: u32) -> Option<u64> {
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let days_in_month = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return None,
    };
    if !(1970..=9999).contains(&year) || !(1..=days_in_month).contains(&day) {
        return None;
    }
    // Count from 1 March, so that the leap day ends the year.
    let (y, m) = if month > 2 {
        (year, month - 3)
    } else {
        (year - 1, month + 9)
    };
    let days = y * 365 + y / 4 - y / 100 + y / 400 + (m * 153 + 2) / 5 + day - 1;
    Some((days - 719_468) as u64 * 86_400)
}

fn digits(b: &[u8]) -> Option<u32> {
    b.iter().try_fold(0u32, |n, &c| {
        c.is_ascii_digit().then(|| n * 10 + (c - b'0') as u32)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unix_dates() {
        assert_eq!(unix_date(1970, 1, 1), Some(0));
        assert_eq!(unix_date(2000, 2, 29), Some(951_782_400));
        assert_eq!(unix_date(2025, 7, 14), Some(1_752_451_200));
        assert_eq!(unix_date(2100, 3, 1), Some(4_107_542_400));
        for (y, m, d) in [
            (2025, 2, 29),
            (2100, 2, 29),
            (2025, 13, 1),
            (2025, 0, 1),
            (2025, 4, 31),
            (2025, 1, 0),
            (1969, 1, 1),
        ] {
            assert_eq!(unix_date(y, m, d), None);
        }
    }
}
