//! Strict base64url (RFC 4648 section 5) without padding.
use crate::ParseError;

const fn table() -> [u8; 256] {
    let mut t = [0xffu8; 256];
    let alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut i = 0;
    while i < 64 {
        t[alphabet[i] as usize] = i as u8;
        i += 1;
    }
    t
}
static TABLE: [u8; 256] = table();

/// Decodes `input` into `out` and returns the number of bytes written.
///
/// Rejects padding, whitespace, the standard alphabet's `+` and `/`, and
/// non-zero trailing bits, so every byte string has exactly one encoding.
pub fn decode(input: &[u8], out: &mut [u8]) -> Result<usize, ParseError> {
    let tail = input.len() % 4;
    if tail == 1 {
        return Err(ParseError::BadBase64);
    }
    let len = input.len() / 4 * 3 + if tail == 0 { 0 } else { tail - 1 };
    if len > out.len() {
        return Err(ParseError::TooLong);
    }
    let (groups, rest) = input.as_chunks::<4>();
    for (c, g) in groups.iter().zip(out.as_chunks_mut::<3>().0) {
        let (a, b, d, e) = (
            TABLE[c[0] as usize],
            TABLE[c[1] as usize],
            TABLE[c[2] as usize],
            TABLE[c[3] as usize],
        );
        if (a | b | d | e) & 0xc0 != 0 {
            return Err(ParseError::BadBase64);
        }
        g[0] = a << 2 | b >> 4;
        g[1] = b << 4 | d >> 2;
        g[2] = d << 6 | e;
    }
    if tail >= 2 {
        let (a, b) = (TABLE[rest[0] as usize], TABLE[rest[1] as usize]);
        let d = if tail == 3 {
            TABLE[rest[2] as usize]
        } else {
            0
        };
        if (a | b | d) & 0xc0 != 0 {
            return Err(ParseError::BadBase64);
        }
        let spare = if tail == 2 { b & 0x0f } else { d & 0x03 };
        if spare != 0 {
            return Err(ParseError::BadBase64);
        }
        out[len - (tail - 1)] = a << 2 | b >> 4;
        if tail == 3 {
            out[len - 1] = b << 4 | d >> 2;
        }
    }
    Ok(len)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(input: &[u8], want: &[u8]) {
        let mut out = [0u8; 32];
        let n = decode(input, &mut out).unwrap();
        assert_eq!(&out[..n], want);
    }

    #[test]
    fn rfc4648_vectors() {
        ok(b"", b"");
        ok(b"Zg", b"f");
        ok(b"Zm8", b"fo");
        ok(b"Zm9v", b"foo");
        ok(b"Zm9vYg", b"foob");
        ok(b"Zm9vYmE", b"fooba");
        ok(b"Zm9vYmFy", b"foobar");
        ok(b"-_-_", &[0xfb, 0xff, 0xbf]);
    }

    #[test]
    fn rejects_non_canonical_input() {
        let mut out = [0u8; 32];
        for bad in [
            &b"Z"[..],
            b"Zg==",
            b"Zh",
            b"Zm9",
            b"Zm9v\n",
            b"+/+/",
            b"Zm 9",
            b"Zm9vY",
        ] {
            assert_eq!(decode(bad, &mut out), Err(ParseError::BadBase64), "{bad:?}");
        }
        assert_eq!(decode(b"Zm9v", &mut [0u8; 2]), Err(ParseError::TooLong));
    }
}
