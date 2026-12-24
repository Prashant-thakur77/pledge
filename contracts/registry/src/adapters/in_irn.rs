//! India: the QR code that the Invoice Registration Portal signs for every
//! registered e-invoice.
use super::{digits, id_hash, tagged_hash, unix_date, unnamed};
use crate::{
    errors::Error,
    storage,
    types::{Config, Derived, GovKey, Jurisdiction, Level},
};
use pledge_crypto::{
    b64url,
    json_min::{self, Value},
    jws, rs256, ParseError,
};
use soroban_sdk::{symbol_short, Bytes, Env};

/// Real tokens are 900 to 1,000 characters long.
const MAX: usize = 1536;
/// An IRN can be cancelled at the portal for 24 hours.
const CANCEL_WINDOW: u64 = 86_400;
/// `IrnDt` is Indian Standard Time without saying so.
const IST_OFFSET: u64 = 19_800;

impl From<ParseError> for Error {
    fn from(_: ParseError) -> Self {
        Error::BadDocument
    }
}

pub fn derive(env: &Env, config: &Config, token: &Bytes) -> Result<Derived, Error> {
    let mut buf = [0u8; MAX];
    let text = buf
        .get_mut(..token.len() as usize)
        .ok_or(Error::BadDocument)?;
    token.copy_into_slice(text);
    let parts = jws::split(text)?;

    let mut header = [0u8; 512];
    let kid = Bytes::from_slice(env, jws::rs256_kid(parts.header, &mut header)?);
    let key = storage::gov_key(env, &kid).ok_or(Error::UnknownKid)?;

    let mut signature = [0u8; rs256::LEN];
    if b64url::decode(parts.signature, &mut signature) != Ok(rs256::LEN) {
        return Err(Error::BadGovSignature);
    }
    let digest = env
        .crypto()
        .sha256(&token.slice(..parts.signed_len as u32))
        .to_array();
    if !rs256::verify(&key.modulus.to_array(), &signature, &digest) {
        return Err(Error::BadGovSignature);
    }

    let mut payload = [0u8; MAX];
    let len = b64url::decode(parts.payload, &mut payload)?;
    let [issuer, data] = json_min::members(&payload[..len], ["iss", "data"])?;
    if Bytes::from_slice(env, issuer.plain_str()?) != key.issuer {
        return Err(Error::BadGovSignature);
    }
    let Value::Str { raw, .. } = data else {
        return Err(Error::BadDocument);
    };
    let mut document = [0u8; MAX];
    let len = json_min::unescape(raw, &mut document)?;
    let [seller, buyer, kind, total, irn, irn_date] = json_min::members(
        &document[..len],
        [
            "SellerGstin",
            "BuyerGstin",
            "DocTyp",
            "TotInvVal",
            "Irn",
            "IrnDt",
        ],
    )?;

    // Credit and debit notes are signed too, but nobody owes their amount.
    if kind.plain_str()? != b"INV" {
        return Err(Error::Unsupported);
    }
    // "URP" marks a self-invoice for an unregistered supplier.
    let seller = seller.plain_str()?;
    if seller.len() != 15 {
        return Err(Error::Unsupported);
    }
    let irn = irn.plain_str()?;
    if irn.len() != 64 || !irn.iter().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f')) {
        return Err(Error::BadDocument);
    }
    let issued = issued_at(env, &key, irn_date.plain_str()?)?;
    // "URP" stands for every buyer without an Indian tax number, which is
    // every foreign one. Each invoice gets a reference of its own instead.
    let buyer_ref = match buyer.plain_str()? {
        b"URP" => {
            let mut id = [0u8; 4 + 64];
            id[..4].copy_from_slice(b"URP:");
            id[4..].copy_from_slice(irn);
            unnamed(env, id_hash(env, config, &id))
        }
        buyer => id_hash(env, config, buyer),
    };

    Ok(Derived {
        key: tagged_hash(env, b"IN:", &[&Bytes::from_slice(env, irn)]),
        level: Level::GovSigned,
        jurisdiction: Jurisdiction::India,
        seller_ref: Some(id_hash(env, config, seller)),
        buyer_ref,
        face: json_min::minor_units(total)?,
        currency: symbol_short!("INR"),
        issued,
        evidence: env.crypto().sha256(token).into(),
        test_key: key.test,
    })
}

/// Reads `IrnDt` and holds it against the key's period and the cancel window.
pub(super) fn issued_at(env: &Env, key: &GovKey, text: &[u8]) -> Result<u64, Error> {
    let issued = parse_time(text).ok_or(Error::BadDocument)?;
    if issued < key.not_before || issued > key.not_after {
        return Err(Error::KeyExpired);
    }
    if env.ledger().timestamp() < issued + CANCEL_WINDOW {
        return Err(Error::InCancelWindow);
    }
    Ok(issued)
}

/// Parses `yyyy-MM-dd HH:mm:ss` in Indian time.
fn parse_time(b: &[u8]) -> Option<u64> {
    if b.len() != 19 || [b[4], b[7], b[10], b[13], b[16]] != *b"-- ::" {
        return None;
    }
    let date = unix_date(digits(&b[..4])?, digits(&b[5..7])?, digits(&b[8..10])?)?;
    let (h, m, s) = (digits(&b[11..13])?, digits(&b[14..16])?, digits(&b[17..])?);
    if h > 23 || m > 59 || s > 59 {
        return None;
    }
    (date + (h * 3600 + m * 60 + s) as u64).checked_sub(IST_OFFSET)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times() {
        assert_eq!(parse_time(b"2025-07-14 12:44:00"), Some(1_752_477_240));
        for bad in [
            &b"2025-07-14T12:44:00"[..],
            b"2025-07-14 24:00:00",
            b"2025-07-14 12:60:00",
            b"2025-07-14 12:44",
            b"1970-01-01 00:00:00",
            b"2025-7-014 12:44:00",
        ] {
            assert_eq!(parse_time(bad), None);
        }
    }
}
