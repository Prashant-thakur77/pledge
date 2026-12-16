//! The parsers must never panic, and whatever they accept must be unambiguous.
#![no_main]
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use libfuzzer_sys::fuzz_target;
use pledge_crypto::{b64url, json_min, jws, rs256};

fuzz_target!(|data: &[u8]| {
    let mut out = [0u8; 2048];
    match (b64url::decode(data, &mut out), URL_SAFE_NO_PAD.decode(data)) {
        (Ok(n), Ok(want)) => assert_eq!(&out[..n], &want[..]),
        (Err(pledge_crypto::ParseError::TooLong), _) | (Err(_), Err(_)) => {}
        (got, want) => panic!("decoders disagree: {got:?} {want:?}"),
    }
    if let Ok([v]) = json_min::members(data, ["a"]) {
        let _ = json_min::minor_units(v);
        if let json_min::Value::Str { raw, .. } = v {
            let _ = json_min::unescape(raw, &mut out);
        }
    }
    if let Ok(p) = jws::split(data) {
        assert_eq!(data[p.signed_len], b'.');
        let _ = jws::rs256_kid(p.header, &mut out);
    }
    if data.len() >= 512 {
        let (n, s): (&[u8; 256], &[u8; 256]) =
            (data[..256].try_into().unwrap(), data[256..512].try_into().unwrap());
        let _ = rs256::verify(n, s, &[0; 32]);
        if rs256::is_valid_modulus(n) && s < n {
            assert_eq!(rs256::power(n, s), rs256::power_limb32(n, s));
        }
    }
});
