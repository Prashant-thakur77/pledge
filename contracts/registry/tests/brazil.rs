mod common;
use common::*;
use pledge_registry::*;
use soroban_sdk::{symbol_short, BytesN};

/// Appends the check digit, computed the long way round as a cross-check.
fn chave(body: &str) -> String {
    let weights = "4329876543298765432987654329876543298765432";
    let sum: u32 = body
        .chars()
        .zip(weights.chars())
        .map(|(c, w)| (c as u32 - 48) * w.to_digit(10).unwrap())
        .sum();
    let r = sum % 11;
    format!("{body}{}", if r < 2 { 0 } else { 11 - r })
}

const BODY: &str = "3524011111111100019155001000000123100000042"; // 43 digits

fn claim(w: &World, chave: &str, face: i128) -> Evidence {
    Evidence::BrazilNfe(NfeClaim {
        chave: w.bytes(chave),
        buyer_ref: BytesN::from_array(&w.env, &[3; 32]),
        face,
    })
}

#[test]
fn registers_once_per_access_key() {
    let w = World::new();
    let c = chave(BODY);
    let e = claim(&w, &c, 150_000);
    assert_eq!(
        w.reg.try_register(&w.seller, &e, &0),
        Err(Ok(Error::SellerNotBound))
    );
    w.reg
        .bind(&w.seller, &Jurisdiction::Brazil, &w.hash_id(&c[6..20]));
    let key = w.reg.register(&w.seller, &e, &0);
    let r = w.reg.record(&key).unwrap();
    assert_eq!(
        (r.level, r.face, r.currency),
        (Level::IssuerSigned, 150_000, symbol_short!("BRL"))
    );
    assert_eq!(r.issued, 1_704_067_200); // January 2024
                                         // A larger amount does not make it a different invoice.
    let inflated = claim(&w, &c, 900_000);
    assert_eq!(
        w.reg.try_register(&w.seller, &inflated, &0),
        Err(Ok(Error::AlreadyRegistered))
    );
}

/// Company numbers issued since July 2026 may hold capital letters.
#[test]
fn accepts_a_company_number_with_letters() {
    let w = World::new();
    let c = chave("35261212ABC34501DE3555001000000123100000042");
    let d = w.reg.inspect(&w.seller, &claim(&w, &c, 1));
    assert_eq!(d.seller_ref, Some(w.hash_id("12ABC34501DE35")));
}

#[test]
fn rejects_malformed_access_keys() {
    let w = World::new();
    let good = chave(BODY);
    let with = |from: usize, s: &str| {
        let mut b = BODY.to_string();
        b.replace_range(from..from + s.len(), s);
        chave(&b)
    };
    let cases = [
        with(0, "99"), // no such state
        with(4, "13"), // no such month
        with(4, "00"),
        with(20, "65"),        // a consumer receipt, not an NF-e
        with(25, "000000000"), // no number
        good[..43].to_string(),
        format!("{good}0"),
        good.replacen('3', "x", 1),
        with(6, "12abc34501DE35"), // lower case
        with(6, "12ABC34501DEA5"), // a letter in its check digits
        with(22, "A01"),           // a letter outside it
    ];
    for c in cases {
        assert_eq!(
            w.reg.try_inspect(&w.seller, &claim(&w, &c, 1)),
            Err(Ok(Error::BadChave)),
            "{c}"
        );
    }
    let last = good.pop_digit();
    let wrong = format!("{}{}", &good[..43], (last + 1) % 10);
    assert_eq!(
        w.reg.try_inspect(&w.seller, &claim(&w, &wrong, 1)),
        Err(Ok(Error::BadCheckDigit))
    );
}

trait LastDigit {
    fn pop_digit(&self) -> u32;
}
impl LastDigit for String {
    fn pop_digit(&self) -> u32 {
        self.chars().last().unwrap().to_digit(10).unwrap()
    }
}
