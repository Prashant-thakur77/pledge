//! RSASSA-PKCS1-v1_5 verification with SHA-256, a 2048-bit modulus and
//! public exponent 65537 (RFC 8017 section 8.2.2).
//!
//! All inputs are public, so nothing here needs to run in constant time.
use crypto_bigint::{
    modular::{FixedMontyForm, FixedMontyParams},
    Odd, U2048,
};

pub const LEN: usize = 256;

/// DER prefix of `DigestInfo` for SHA-256.
const DIGEST_INFO: [u8; 19] = [
    0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05,
    0x00, 0x04, 0x20,
];

/// The only encoded message RFC 8017 allows for this digest and key size.
/// Building it and comparing whole blocks leaves no padding to parse, which is
/// what rules out forgeries against lenient parsers.
fn encoded_message(digest: &[u8; 32]) -> [u8; LEN] {
    let mut em = [0xffu8; LEN];
    em[0] = 0x00;
    em[1] = 0x01;
    let t = LEN - 32 - DIGEST_INFO.len();
    em[t - 1] = 0x00;
    em[t..LEN - 32].copy_from_slice(&DIGEST_INFO);
    em[LEN - 32..].copy_from_slice(digest);
    em
}

/// True if `n` can be a 2048-bit RSA modulus: odd and with its top bit set.
pub fn is_valid_modulus(n: &[u8; LEN]) -> bool {
    n[0] & 0x80 != 0 && n[LEN - 1] & 1 == 1
}

/// Verifies `signature` over the message whose SHA-256 is `digest`.
pub fn verify(n: &[u8; LEN], signature: &[u8; LEN], digest: &[u8; 32]) -> bool {
    // Big-endian arrays of equal length compare like the integers they encode.
    is_valid_modulus(n)
        && signature < n
        && power(n, signature) == Some(U2048::from_be_slice(&encoded_message(digest)))
}

/// The same check with [`limb32`]. It needs about a fifth less CPU, but the
/// maintained library is worth more than that, so this one only cross-checks it
/// in tests and benchmarks.
pub fn verify_limb32(n: &[u8; LEN], signature: &[u8; LEN], digest: &[u8; 32]) -> bool {
    is_valid_modulus(n)
        && signature < n
        && limb32::pow65537(n, signature) == encoded_message(digest)
}

/// `s^65537 mod n`, or `None` for an even modulus.
#[doc(hidden)]
pub fn power(n: &[u8; LEN], s: &[u8; LEN]) -> Option<U2048> {
    let modulus = Odd::new(U2048::from_be_slice(n)).into_option()?;
    let params = FixedMontyParams::new_vartime(modulus);
    let s = FixedMontyForm::new(&U2048::from_be_slice(s), &params);
    let mut acc = s;
    for _ in 0..16 {
        acc = acc.square();
    }
    Some((acc * s).retrieve())
}

/// `s^65537 mod n` with the 32-bit routine, for differential tests.
#[doc(hidden)]
pub fn power_limb32(n: &[u8; LEN], s: &[u8; LEN]) -> Option<U2048> {
    Some(U2048::from_be_slice(&limb32::pow65537(n, s)))
}

/// Montgomery arithmetic on 32-bit limbs, whose products fit the 64-bit
/// multiply WebAssembly has.
mod limb32 {
    use super::LEN;

    const L: usize = LEN / 4;
    type Int = [u32; L];

    fn from_be(b: &[u8; LEN]) -> Int {
        let mut r = [0u32; L];
        for (limb, c) in r.iter_mut().rev().zip(b.as_chunks::<4>().0) {
            *limb = u32::from_be_bytes(*c);
        }
        r
    }

    fn to_be(a: &Int) -> [u8; LEN] {
        let mut r = [0u8; LEN];
        for (c, limb) in r.as_chunks_mut::<4>().0.iter_mut().zip(a.iter().rev()) {
            c.copy_from_slice(&limb.to_be_bytes());
        }
        r
    }

    fn less(a: &Int, b: &Int) -> bool {
        a.iter().rev().lt(b.iter().rev())
    }

    /// `a - b mod 2^2048`.
    fn sub(a: &Int, b: &Int) -> Int {
        let mut r = [0u32; L];
        let mut borrow = 0u64;
        for i in 0..L {
            let d = (a[i] as u64).wrapping_sub(b[i] as u64).wrapping_sub(borrow);
            r[i] = d as u32;
            borrow = d >> 63;
        }
        r
    }

    /// `-n^-1 mod 2^32` by Newton iteration; `n` is odd.
    fn neg_inv(n0: u32) -> u32 {
        let mut x = n0; // correct to 3 bits
        for _ in 0..4 {
            x = x.wrapping_mul(2u32.wrapping_sub(n0.wrapping_mul(x)));
        }
        x.wrapping_neg()
    }

    /// `a * b * 2^-2048 mod n` (coarsely integrated operand scanning).
    ///
    /// Both products of a row are accumulated in one pass: each carry stays
    /// below 2^32, so no step overflows 64 bits.
    fn mul(a: &Int, b: &Int, n: &Int, k: u32) -> Int {
        let mut t = [0u32; L];
        let mut top = 0u64;
        for &ai in a {
            let ai = ai as u64;
            let low = ai * b[0] as u64 + t[0] as u64;
            let m = (low as u32).wrapping_mul(k) as u64;
            let mut c1 = low >> 32;
            let mut c2 = (m * n[0] as u64 + (low as u32) as u64) >> 32;
            for j in 1..L {
                let x = ai * b[j] as u64 + t[j] as u64 + c1;
                c1 = x >> 32;
                let y = m * n[j] as u64 + (x as u32) as u64 + c2;
                c2 = y >> 32;
                t[j - 1] = y as u32;
            }
            let s = top + c1 + c2;
            t[L - 1] = s as u32;
            top = s >> 32;
        }
        if top != 0 || !less(&t, n) {
            sub(&t, n)
        } else {
            t
        }
    }

    /// `s^65537 mod n` for odd `n` with its top bit set and `s < n`.
    pub fn pow65537(n: &[u8; LEN], s: &[u8; LEN]) -> [u8; LEN] {
        let (n, s) = (from_be(n), from_be(s));
        let k = neg_inv(n[0]);
        // 2^2048 mod n, because n > 2^2047.
        let one = sub(&[0; L], &n);
        // 2 * 2^2048 mod n, then 11 squarings reach 2^2048 * 2^2048 mod n.
        let carry = one[L - 1] >> 31 != 0;
        let mut r2 = [0u32; L];
        for i in 0..L {
            r2[i] = one[i] << 1 | if i == 0 { 0 } else { one[i - 1] >> 31 };
        }
        if carry || !less(&r2, &n) {
            r2 = sub(&r2, &n);
        }
        for _ in 0..11 {
            r2 = mul(&r2, &r2, &n, k);
        }
        let base = mul(&s, &r2, &n, k);
        let mut acc = base;
        for _ in 0..16 {
            acc = mul(&acc, &acc, &n, k);
        }
        // Multiplying by plain `s` also leaves Montgomery form.
        to_be(&mul(&acc, &s, &n, k))
    }
}
