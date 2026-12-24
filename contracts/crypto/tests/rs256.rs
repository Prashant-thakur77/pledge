use pledge_crypto::{b64url, json_min, jws, rs256};
use proptest::prelude::*;
use rsa::{
    pkcs1v15::SigningKey,
    pkcs8::DecodePublicKey,
    signature::{SignatureEncoding, Signer},
    traits::PublicKeyParts,
    RsaPrivateKey, RsaPublicKey,
};
use sha2::{Digest, Sha256};
use std::sync::OnceLock;

fn key() -> &'static (SigningKey<Sha256>, [u8; 256]) {
    static K: OnceLock<(SigningKey<Sha256>, [u8; 256])> = OnceLock::new();
    K.get_or_init(|| {
        let k = RsaPrivateKey::new(&mut rand::thread_rng(), 2048).unwrap();
        let n = k.n().to_bytes_be().try_into().unwrap();
        (SigningKey::new(k), n)
    })
}

fn sign(m: &[u8]) -> [u8; 256] {
    key().0.sign(m).to_bytes().as_ref().try_into().unwrap()
}

fn sha(m: &[u8]) -> [u8; 32] {
    Sha256::digest(m).into()
}

fn both(n: &[u8; 256], s: &[u8; 256], d: &[u8; 32]) -> bool {
    let r = rs256::verify(n, s, d);
    assert_eq!(r, rs256::verify_limb32(n, s, d), "implementations disagree");
    r
}

fn verify_token(n: &[u8; 256], token: &[u8]) -> bool {
    let p = jws::split(token).unwrap();
    let mut s = [0u8; 256];
    assert_eq!(b64url::decode(p.signature, &mut s), Ok(256));
    both(n, &s, &sha(&token[..p.signed_len]))
}

/// RFC 7515 appendix A.2.
#[test]
fn rfc7515_a2() {
    let n_b64 = "ofgWCuLjybRlzo0tZWJjNiuSfb4p4fAkd_wWJcyQoTbji9k0l8W26mPddxHmfHQp-Vaw-4qPCJrcS2mJPMEzP1Pt0Bm4d4QlL-yRT-SFd2lZS-pCgNMsD1W_YpRPEwOWvG6b32690r2jZ47soMZo9wGzjb_7OMg0LOL-bSf63kpaSHSXndS5z5rexMdbBYUsLA9e-KXBdQOS-UTo7WTBEMa2R2CapHg665xsmtdVMTBQY4uDZlxvb3qCo5ZwKh9kG4LT6_I5IhlJH7aGhyxXFvUK-DWNmoudF8NAco9_h9iaGNj8q2ethFkMLs91kzk2PAcDTW9gb54h4FRWyuXpoQ";
    let token = b"eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ.cC4hiUPoj9Eetdgtv3hF80EGrhuB__dzERat0XF9g2VtQgr9PJbu3XOiZj5RZmh7AAuHIm4Bh-0Qc_lF5YKt_O8W2Fp5jujGbds9uJdbF9CUAr7t1dnZcAcQjbKBYNX4BAynRFdiuB--f_nZLgrnbyTyWzO75vRK5h6xBArLIARNPvkSjtQBMHlb1L07Qe7K0GarZRmB_eSN9383LcOLn6_dO--xi12jzDwusC-eOkHWEsqtFZESc6BfI7noOPqvhJ1phCnvWh6IeYI2w9QOYEUipUTI8np6LbgGY9Fs98rqVt5AXLIhWkWywlVmtVrBp0igcN_IoypGlUPQGe77Rw";
    let mut n = [0u8; 256];
    assert_eq!(b64url::decode(n_b64.as_bytes(), &mut n), Ok(256));
    assert!(verify_token(&n, token));
    assert!(!both(&n, &[7; 256], &sha(b"other")));
}

/// The sample QR printed in NIC's "Qrcode_procedure.pdf", checked against the
/// production key published on the e-invoice portal.
#[test]
fn nic_published_sample() {
    let pem = include_str!("../../../fixtures/in/keys/nic_irp1_4DE1544A.pem");
    let n: [u8; 256] = RsaPublicKey::from_public_key_pem(pem)
        .unwrap()
        .n()
        .to_bytes_be()
        .try_into()
        .unwrap();
    let token = include_str!("../../../fixtures/in/nic_published_sample.jwt").trim();
    assert!(verify_token(&n, token.as_bytes()));

    let p = jws::split(token.as_bytes()).unwrap();
    let (mut h, mut b, mut d) = ([0u8; 512], [0u8; 1024], [0u8; 1024]);
    assert_eq!(
        jws::rs256_kid(p.header, &mut h),
        Ok(&b"4DE1544AE695BDC84EC7BC12F2F57F813F44E301"[..])
    );
    let len = b64url::decode(p.payload, &mut b).unwrap();
    let [iss, data] = json_min::members(&b[..len], ["iss", "data"]).unwrap();
    assert_eq!(iss.plain_str(), Ok(&b"NIC"[..]));
    let json_min::Value::Str { raw, .. } = data else {
        panic!("data is not a string")
    };
    let len = json_min::unescape(raw, &mut d).unwrap();
    let [value, issued] = json_min::members(&d[..len], ["TotInvVal", "IrnDt"]).unwrap();
    assert_eq!(json_min::minor_units(value), Ok(200));
    assert_eq!(issued.plain_str(), Ok(&b"2025-07-14 12:44:00"[..]));

    // Every single-character change to the signed part must be caught.
    for i in (0..p.signed_len).step_by(97) {
        let mut t = token.as_bytes().to_vec();
        if t[i] != b'.' {
            t[i] = if t[i] == b'A' { b'B' } else { b'A' };
            assert!(!verify_token(&n, &t), "byte {i}");
        }
    }
}

#[test]
fn rejects_signature_representatives_out_of_range() {
    let n = &key().1;
    let d = sha(b"m");
    assert!(both(n, &sign(b"m"), &d));
    let mut one = [0u8; 256];
    one[255] = 1;
    for bad in [*n, [0xff; 256], [0; 256], one] {
        assert!(!both(n, &bad, &d));
    }
}

#[test]
fn rejects_unusable_moduli() {
    let (mut even, mut short) = (key().1, key().1);
    even[255] &= 0xfe;
    short[0] &= 0x7f;
    for bad in [even, short, [0; 256]] {
        assert!(!both(&bad, &sign(b"m"), &sha(b"m")));
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(128))]

    #[test]
    fn accepts_every_genuine_signature(m in prop::collection::vec(any::<u8>(), 0..200)) {
        prop_assert!(both(&key().1, &sign(&m), &sha(&m)));
    }

    #[test]
    fn rejects_any_flipped_bit(byte in 0usize..256, bit in 0u8..8) {
        let mut s = sign(b"m");
        s[byte] ^= 1 << bit;
        prop_assert!(!both(&key().1, &s, &sha(b"m")));
    }

    /// Arbitrary odd moduli exercise the carry and final-subtraction paths.
    #[test]
    fn implementations_agree_on_random_input(
        mut n in prop::collection::vec(any::<u8>(), 256),
        s in prop::collection::vec(any::<u8>(), 256),
        high in any::<bool>(),
    ) {
        n[0] |= 0x80;
        n[255] |= 1;
        if high {
            n[..128].fill(0xff);
        }
        let (n, s): ([u8; 256], [u8; 256]) = (n.try_into().unwrap(), s.try_into().unwrap());
        prop_assume!(s < n);
        prop_assert_eq!(rs256::power(&n, &s), rs256::power_limb32(&n, &s));
    }

    /// No input may panic the parsers.
    #[test]
    fn parsers_never_panic(b in prop::collection::vec(any::<u8>(), 0..300)) {
        let mut out = [0u8; 256];
        let _ = b64url::decode(&b, &mut out);
        let _ = json_min::members(&b, ["a", "b"]);
        let _ = json_min::unescape(&b, &mut out);
        let _ = jws::split(&b);
    }
}

/// The published attack signatures for RSA with SHA-256: padding that hides
/// other bytes, wrong hashes, odd encodings, signatures out of range.
#[test]
fn published_attack_signatures_are_refused() {
    use wycheproof::{
        rsa_pkcs1_verify::{TestName, TestSet},
        TestResult,
    };
    let set = TestSet::load(TestName::Rsa2048Sha256).unwrap();
    let (mut accepted, mut refused) = (0, 0);
    for group in set.test_groups {
        // Government keys all have the exponent 65537, and the contract knows
        // no other: signatures that are only right for 3 do not count.
        let known = group.key.e.as_ref() == [1, 0, 1];
        let n = group.key.n.as_ref();
        let n: [u8; 256] = n[n.len() - 256..].try_into().unwrap();
        for t in group.tests {
            // The contract takes signatures of exactly 256 bytes.
            let ok =
                <[u8; 256]>::try_from(t.sig.as_ref()).is_ok_and(|s| both(&n, &s, &sha(&t.msg)));
            match t.result {
                TestResult::Valid => assert_eq!(ok, known, "{}: {}", t.tc_id, t.comment),
                TestResult::Invalid => assert!(!ok, "{}: {}", t.tc_id, t.comment),
                // A padding without its NULL, which some libraries let pass.
                TestResult::Acceptable => assert!(!ok, "{}: {}", t.tc_id, t.comment),
            }
            if ok {
                accepted += 1
            } else {
                refused += 1
            }
        }
    }
    println!("{accepted} accepted, {refused} refused");
    assert!(accepted > 0 && refused > 200);
}
