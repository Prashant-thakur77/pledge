//! Reads named members of a flat JSON object without allocating.
//!
//! The whole document is validated against a strict subset of JSON: one object
//! whose values are strings, numbers, `true`, `false` or `null`. Nested objects
//! and arrays are rejected, and so is a repeated key among those requested.
use crate::ParseError;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Value<'a> {
    /// Raw string contents, escapes still encoded.
    Str { raw: &'a [u8], escaped: bool },
    /// A syntactically valid JSON number.
    Num(&'a [u8]),
    /// `true`, `false` or `null`.
    Other(&'a [u8]),
}

impl<'a> Value<'a> {
    /// The string's bytes, if it is a string without escape sequences.
    pub fn plain_str(self) -> Result<&'a [u8], ParseError> {
        match self {
            Value::Str {
                raw,
                escaped: false,
            } => Ok(raw),
            _ => Err(ParseError::MissingKey),
        }
    }
}

struct Cursor<'a> {
    b: &'a [u8],
    i: usize,
}

impl<'a> Cursor<'a> {
    fn ws(&mut self) {
        while matches!(self.b.get(self.i), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.i += 1;
        }
    }

    fn eat(&mut self, c: u8) -> Result<(), ParseError> {
        if self.b.get(self.i) == Some(&c) {
            self.i += 1;
            Ok(())
        } else {
            Err(ParseError::BadJson)
        }
    }

    fn string(&mut self) -> Result<(&'a [u8], bool), ParseError> {
        self.eat(b'"')?;
        let start = self.i;
        let mut escaped = false;
        loop {
            match self.b.get(self.i).ok_or(ParseError::BadJson)? {
                b'"' => {
                    let raw = &self.b[start..self.i];
                    self.i += 1;
                    return Ok((raw, escaped));
                }
                b'\\' => {
                    escaped = true;
                    match self.b.get(self.i + 1).ok_or(ParseError::BadJson)? {
                        b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't' => self.i += 2,
                        b'u' => {
                            let hex = self.b.get(self.i + 2..self.i + 6);
                            if !hex
                                .ok_or(ParseError::BadJson)?
                                .iter()
                                .all(u8::is_ascii_hexdigit)
                            {
                                return Err(ParseError::BadJson);
                            }
                            self.i += 6;
                        }
                        _ => return Err(ParseError::BadJson),
                    }
                }
                0..=0x1f => return Err(ParseError::BadJson),
                _ => self.i += 1,
            }
        }
    }

    fn digits(&mut self) -> Result<(), ParseError> {
        let start = self.i;
        while matches!(self.b.get(self.i), Some(b'0'..=b'9')) {
            self.i += 1;
        }
        if self.i == start {
            return Err(ParseError::BadJson);
        }
        Ok(())
    }

    fn number(&mut self) -> Result<&'a [u8], ParseError> {
        let start = self.i;
        if self.b.get(self.i) == Some(&b'-') {
            self.i += 1;
        }
        let int = self.i;
        self.digits()?;
        if self.b[int] == b'0' && self.i - int > 1 {
            return Err(ParseError::BadJson);
        }
        if self.b.get(self.i) == Some(&b'.') {
            self.i += 1;
            self.digits()?;
        }
        if matches!(self.b.get(self.i), Some(b'e' | b'E')) {
            self.i += 1;
            if matches!(self.b.get(self.i), Some(b'+' | b'-')) {
                self.i += 1;
            }
            self.digits()?;
        }
        Ok(&self.b[start..self.i])
    }

    fn value(&mut self) -> Result<Value<'a>, ParseError> {
        match self.b.get(self.i).ok_or(ParseError::BadJson)? {
            b'"' => {
                let (raw, escaped) = self.string()?;
                Ok(Value::Str { raw, escaped })
            }
            b'-' | b'0'..=b'9' => Ok(Value::Num(self.number()?)),
            _ => {
                for word in [&b"true"[..], b"false", b"null"] {
                    if self.b[self.i..].starts_with(word) {
                        self.i += word.len();
                        return Ok(Value::Other(word));
                    }
                }
                Err(ParseError::BadJson)
            }
        }
    }
}

/// Returns the values of `keys`, in order, from the flat object `json`.
///
/// Every key must be present exactly once. Other members are validated and
/// skipped. Keys containing escapes are rejected, because they could hide a
/// duplicate.
pub fn members<'a, const N: usize>(
    json: &'a [u8],
    keys: [&str; N],
) -> Result<[Value<'a>; N], ParseError> {
    core::str::from_utf8(json).map_err(|_| ParseError::BadJson)?;
    let mut found: [Option<Value<'a>>; N] = [None; N];
    let mut c = Cursor { b: json, i: 0 };
    c.ws();
    c.eat(b'{')?;
    c.ws();
    if c.b.get(c.i) == Some(&b'}') {
        c.i += 1;
    } else {
        loop {
            c.ws();
            let (key, escaped) = c.string()?;
            if escaped {
                return Err(ParseError::BadJson);
            }
            c.ws();
            c.eat(b':')?;
            c.ws();
            let v = c.value()?;
            if let Some(slot) = keys.iter().position(|k| k.as_bytes() == key) {
                if found[slot].replace(v).is_some() {
                    return Err(ParseError::DuplicateKey);
                }
            }
            c.ws();
            match c.b.get(c.i) {
                Some(b',') => c.i += 1,
                Some(b'}') => {
                    c.i += 1;
                    break;
                }
                _ => return Err(ParseError::BadJson),
            }
        }
    }
    c.ws();
    if c.i != json.len() {
        return Err(ParseError::BadJson);
    }
    let mut out = [Value::Other(b"null"); N];
    for (o, f) in out.iter_mut().zip(found) {
        *o = f.ok_or(ParseError::MissingKey)?;
    }
    Ok(out)
}

/// Decodes the `\"`, `\\` and `\/` escapes of a JSON string into `out`.
///
/// Used for a JSON document carried inside a JSON string. Any other escape is
/// rejected rather than interpreted.
pub fn unescape(raw: &[u8], out: &mut [u8]) -> Result<usize, ParseError> {
    let (mut i, mut n) = (0, 0);
    while i < raw.len() {
        let mut c = raw[i];
        if c == b'\\' {
            i += 1;
            c = *raw.get(i).ok_or(ParseError::BadJson)?;
            if !matches!(c, b'"' | b'\\' | b'/') {
                return Err(ParseError::BadJson);
            }
        }
        *out.get_mut(n).ok_or(ParseError::TooLong)? = c;
        n += 1;
        i += 1;
    }
    Ok(n)
}

/// Converts a non-negative decimal such as `12908` or `12908.5` to minor units
/// with two decimals. More than two significant decimals, signs and exponents
/// are rejected: rounding a signed amount is never our call.
pub fn minor_units(v: Value) -> Result<i128, ParseError> {
    let b = match v {
        Value::Num(b) => b,
        Value::Str {
            raw,
            escaped: false,
        } => raw,
        _ => return Err(ParseError::MissingKey),
    };
    let (mut total, mut int_digits, mut decimals) = (0i128, 0u32, None::<u32>);
    for &c in b {
        match c {
            b'0'..=b'9' => {
                let digit = (c - b'0') as i128;
                match decimals.as_mut() {
                    None => int_digits += 1,
                    Some(d) => {
                        *d += 1;
                        if *d > 2 {
                            if digit != 0 {
                                return Err(ParseError::BadJson);
                            }
                            continue;
                        }
                    }
                }
                total = total
                    .checked_mul(10)
                    .and_then(|t| t.checked_add(digit))
                    .ok_or(ParseError::TooLong)?;
            }
            b'.' if decimals.is_none() && int_digits > 0 => decimals = Some(0),
            _ => return Err(ParseError::BadJson),
        }
    }
    let scale = match decimals {
        _ if int_digits == 0 => return Err(ParseError::BadJson),
        Some(0) => return Err(ParseError::BadJson),
        None => 100,
        Some(1) => 10,
        Some(_) => 1,
    };
    total.checked_mul(scale).ok_or(ParseError::TooLong)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_members_in_requested_order() {
        let j = br#" { "a" : "x" , "n":-1.5e3,"t":true, "b":"y" } "#;
        let [b, a, n] = members(j, ["b", "a", "n"]).unwrap();
        assert_eq!(a.plain_str().unwrap(), b"x");
        assert_eq!(b.plain_str().unwrap(), b"y");
        assert_eq!(n, Value::Num(b"-1.5e3"));
    }

    #[test]
    fn rejects_ambiguous_or_malformed_documents() {
        use ParseError::*;
        let cases: &[(&[u8], ParseError)] = &[
            (br#"{"a":1,"a":2}"#, DuplicateKey),
            (br#"{"a":1,"\u0061":2}"#, BadJson),
            (br#"{"a":{"b":1}}"#, BadJson),
            (br#"{"a":[1]}"#, BadJson),
            (br#"{"b":1}"#, MissingKey),
            (br#"{}"#, MissingKey),
            (br#"{"a":1"#, BadJson),
            (br#"{"a":1}x"#, BadJson),
            (br#"{"a":01}"#, BadJson),
            (br#"{"a":1.}"#, BadJson),
            (br#"{"a":1,}"#, BadJson),
            (br#"{"a":"\x"}"#, BadJson),
            (br#"{"a":"\u00g0"}"#, BadJson),
            (b"{\"a\":\"\n\"}", BadJson),
            (b"{\"a\":\"\xff\"}", BadJson),
            (br#"{"a":"unterminated}"#, BadJson),
            (br#"{"a":nul}"#, BadJson),
            (b"", BadJson),
        ];
        for (j, want) in cases {
            assert_eq!(
                members(j, ["a"]),
                Err(*want),
                "{}",
                core::str::from_utf8(j).unwrap_or("?")
            );
        }
    }

    #[test]
    fn unescapes_only_structural_escapes() {
        let mut out = [0u8; 16];
        let n = unescape(br#"{\"a\":\"1\/2\"}"#, &mut out).unwrap();
        assert_eq!(&out[..n], br#"{"a":"1/2"}"#);
        assert_eq!(unescape(br"\n", &mut out), Err(ParseError::BadJson));
        assert_eq!(unescape(b"\\", &mut out), Err(ParseError::BadJson));
        assert_eq!(unescape(b"abc", &mut out[..2]), Err(ParseError::TooLong));
    }

    #[test]
    fn amounts_to_minor_units() {
        for (s, want) in [
            ("0", 0),
            ("12908", 1_290_800),
            ("12908.5", 1_290_850),
            ("12908.05", 1_290_805),
            ("1.2300", 123),
        ] {
            assert_eq!(minor_units(Value::Num(s.as_bytes())), Ok(want), "{s}");
        }
        for s in ["-1", "1e3", "1.234", ".5", "1.", "", "1.2.3"] {
            assert!(minor_units(Value::Num(s.as_bytes())).is_err(), "{s}");
        }
        assert!(minor_units(Value::Num(&[b'9'; 60])).is_err());
    }
}
