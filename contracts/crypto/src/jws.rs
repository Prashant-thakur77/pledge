//! Splits and checks a compact JWS (`header.payload.signature`).
use crate::{b64url, json_min, ParseError};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Parts<'a> {
    pub header: &'a [u8],
    pub payload: &'a [u8],
    pub signature: &'a [u8],
    /// Length of `header.payload`, the prefix the signature covers.
    pub signed_len: usize,
}

pub fn split(jws: &[u8]) -> Result<Parts<'_>, ParseError> {
    let mut it = jws.split(|&c| c == b'.');
    match (it.next(), it.next(), it.next(), it.next()) {
        (Some(header), Some(payload), Some(signature), None)
            if !header.is_empty() && !payload.is_empty() && !signature.is_empty() =>
        {
            Ok(Parts {
                header,
                payload,
                signature,
                signed_len: header.len() + 1 + payload.len(),
            })
        }
        _ => Err(ParseError::BadJws),
    }
}

/// Decodes the header into `buf` and returns its `kid`, requiring `alg` to be
/// exactly `RS256`.
pub fn rs256_kid<'b>(header_b64: &[u8], buf: &'b mut [u8]) -> Result<&'b [u8], ParseError> {
    let n = b64url::decode(header_b64, buf)?;
    let [alg, kid] = json_min::members(&buf[..n], ["alg", "kid"])?;
    if alg.plain_str()? != b"RS256" {
        return Err(ParseError::BadJws);
    }
    kid.plain_str()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_exactly_three_segments() {
        let p = split(b"aa.bbb.c").unwrap();
        assert_eq!(
            (p.header, p.payload, p.signature, p.signed_len),
            (&b"aa"[..], &b"bbb"[..], &b"c"[..], 6)
        );
        for bad in [&b"a.b"[..], b"a.b.c.d", b".b.c", b"a..c", b"a.b.", b""] {
            assert_eq!(split(bad), Err(ParseError::BadJws));
        }
    }

    #[test]
    fn header_must_be_rs256() {
        let mut buf = [0u8; 64];
        // {"alg":"RS256","kid":"k1"}
        assert_eq!(
            rs256_kid(b"eyJhbGciOiJSUzI1NiIsImtpZCI6ImsxIn0", &mut buf),
            Ok(&b"k1"[..])
        );
        // {"alg":"none","kid":"k1"}
        assert_eq!(
            rs256_kid(b"eyJhbGciOiJub25lIiwia2lkIjoiazEifQ", &mut buf),
            Err(ParseError::BadJws)
        );
        // {"alg":"RS256"}
        assert_eq!(
            rs256_kid(b"eyJhbGciOiJSUzI1NiJ9", &mut buf),
            Err(ParseError::MissingKey)
        );
    }
}
