//! Documents and numbers at the edges of what the parsers accept.
use pledge_crypto::{
    b64url::decode,
    json_min::{members, minor_units, Value},
    rs256::is_valid_modulus,
    ParseError,
};

/// A bad character may not hide behind another one, wherever the two stand.
#[test]
fn base64_refuses_every_set_of_bad_characters() {
    for good in [&b"Zm9v"[..], b"Zm8", b"Zg"] {
        let mut out = [0u8; 3];
        assert_eq!(decode(good, &mut out), Ok(good.len() - 1));
        for places in 1..1 << good.len() {
            let mut bad = good.to_vec();
            for (i, c) in bad.iter_mut().enumerate() {
                if places >> i & 1 == 1 {
                    *c = b'=';
                }
            }
            assert_eq!(
                decode(&bad, &mut out),
                Err(ParseError::BadBase64),
                "{places:b}"
            );
        }
    }
}

#[test]
fn json_strings_may_hold_complete_escapes_only() {
    for raw in [
        r"\u0041",
        r"\u00e9b",
        r"a\u0041\u0042",
        r#"\"\\\/\b\f\n\r\t"#,
    ] {
        let json = format!(r#"{{"a":"{raw}","b":1}}"#);
        let [a, b] = members(json.as_bytes(), ["a", "b"]).unwrap();
        assert_eq!(
            a,
            Value::Str {
                raw: raw.as_bytes(),
                escaped: true
            }
        );
        assert_eq!(a.plain_str(), Err(ParseError::MissingKey));
        assert_eq!(b, Value::Num(b"1"));
    }
    for json in [
        r#"{"a":"\u004"}"#,
        r#"{"a":"\u"}"#,
        r#"{"a":"\u004g"}"#,
        r#"{"a":"\u004"#,
        r#"{"a":"\"#,
    ] {
        assert_eq!(
            members(json.as_bytes(), ["a"]),
            Err(ParseError::BadJson),
            "{json}"
        );
    }
}

#[test]
fn json_numbers_follow_the_grammar() {
    for n in [
        "0", "-0", "7", "10", "120", "-10", "0.5", "-0.05", "10.25", "1e5", "1e+5", "1E-5", "0e0",
        "-1.5e+10",
    ] {
        let json = format!(r#"{{"a":{n},"b":"x"}}"#);
        let [a, b] = members(json.as_bytes(), ["a", "b"]).unwrap();
        assert_eq!(
            (a, b.plain_str()),
            (Value::Num(n.as_bytes()), Ok(&b"x"[..])),
            "{n}"
        );
    }
    for n in [
        "00", "01", "-01", "-", "+1", "1e", "1e+", "1.e5", ".5", "1.5.", "0x1", "1 2",
    ] {
        let json = format!(r#"{{"a":{n}}}"#);
        assert_eq!(
            members(json.as_bytes(), ["a"]),
            Err(ParseError::BadJson),
            "{n}"
        );
    }
}

/// India's portal writes the amount as a number. Some software writes it as text.
#[test]
fn amounts_may_be_written_as_plain_text() {
    let text = |raw, escaped| minor_units(Value::Str { raw, escaped });
    assert_eq!(text(b"12908.5", false), Ok(1_290_850));
    assert_eq!(text(b"12908.5", true), Err(ParseError::MissingKey));
    assert_eq!(text(b"12 908", false), Err(ParseError::BadJson));
    assert_eq!(
        minor_units(Value::Other(b"null")),
        Err(ParseError::MissingKey)
    );
}

#[test]
fn a_modulus_has_2048_bits_and_is_odd() {
    let with = |first: u8, last: u8| {
        let mut n = [0u8; 256];
        (n[0], n[255]) = (first, last);
        is_valid_modulus(&n)
    };
    assert!(with(0x80, 1) && with(0xff, 0xff) && with(0xc3, 0x0b));
    // Too short, even, and both.
    assert!(
        !with(0x7f, 1) && !with(0, 1) && !with(0x80, 0) && !with(0xff, 0xfe) && !with(0x7f, 0xfe)
    );
}
