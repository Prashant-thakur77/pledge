//! Proves that the government signed an Indian e-invoice and shows only what
//! the register needs: the invoice's key, two hashed companies, the amount and
//! the time of signing. The QR code itself stays with the seller.
//!
//! The signed text is `header.payload`, where the payload is the base64url of
//! `{"iss":"NIC","data":"{\"SellerGstin\":\"...\", ...}"}`. The prover says
//! where each field starts. A wrong position cannot help: a field counts only
//! after its whole name with the escaped quotes around it, and a quote inside a
//! value is escaped twice, so no value can pass for a name.
mod rsa;
mod sha256;

/// Eleven SHA-256 blocks, for a `header.payload` of at most 695 characters.
global SIGNED: u32 = 11 * 64;
/// Longest payload in base64url characters, and in bytes.
global CHARS: u32 = 560;
global DATA: u32 = CHARS / 4 * 3;
global GSTIN: u32 = 15;
global TOTAL: u32 = 20;

pub struct Positions {
    seller: u32,
    buyer: u32,
    buyer_len: u32,
    kind: u32,
    total: u32,
    total_len: u32,
    irn: u32,
    issued: u32,
}

fn main(
    modulus: pub [u128; rsa::LIMBS],
    key: pub [Field; 2],
    seller_ref: pub [Field; 2],
    buyer_ref: pub [Field; 2],
    total: pub Field,
    issued: pub Field,
    reduction: [u128; rsa::LIMBS],
    signature: [u8; rsa::BYTES],
    signed: [u8; SIGNED],
    blocks: u32,
    dot: u32,
    at: Positions,
    seller_salt: [u8; 32],
    buyer_salt: [u8; 32],
) {
    // `signed` carries SHA-256's own padding. Nobody can find other blocks
    // that hash to a digest the government signed, so the first `blocks`
    // blocks are its text, padding included, or there is no proof.
    let hash = sha256::blocks(signed, blocks);
    rsa::verify(modulus, reduction, signature, hash);

    let text = Text { data: decode(signed, dot), covered: 3 * (64 * blocks - dot - 1) };

    let _ = text.after(at.kind, r#"\"DocTyp\":\"INV\""#.as_bytes());

    let start = text.after(at.seller, r#"\"SellerGstin\":\""#.as_bytes());
    text.closes(start + GSTIN);
    let seller = company(text.data, start, GSTIN);
    assert_eq(sha256::two_parts(seller_salt, seller, GSTIN), seller_ref);

    // The buyer can also be "URP", one without a tax number.
    let start = text.after(at.buyer, r#"\"BuyerGstin\":\""#.as_bytes());
    assert((at.buyer_len > 0) & (at.buyer_len <= GSTIN));
    text.closes(start + at.buyer_len);
    let buyer = company(text.data, start, at.buyer_len);
    assert_eq(sha256::two_parts(buyer_salt, buyer, at.buyer_len), buyer_ref);

    let start = text.after(at.irn, r#"\"Irn\":\""#.as_bytes());
    text.closes(start + 64);
    let mut tagged = [0; 67];
    for i in 0..3 {
        tagged[i] = "IN:".as_bytes()[i];
    }
    for i in 0..64 {
        tagged[3 + i] = text.data[start + i];
        assert(HEX[tagged[3 + i] as u32]);
    }
    assert_eq(sha256::digest_67(tagged), key);

    // A bare number, taken whole: the object goes on or closes right after it.
    let start = text.after(at.total, r#"\"TotInvVal\":"#.as_bytes());
    assert((at.total_len > 0) & (at.total_len <= TOTAL));
    let end = text.data[start + at.total_len];
    assert((end == 44) | (end == 125));
    text.within(start + at.total_len + 1);
    let mut packed = 0;
    for i in 0..TOTAL {
        if i < at.total_len {
            let c = text.data[start + i];
            assert(AMOUNT[c as u32]);
            packed = packed * 256 + c as Field;
        }
    }
    assert_eq(packed, total);

    let start = text.after(at.issued, r#"\"IrnDt\":\""#.as_bytes());
    text.closes(start + 19);
    let mut packed = 0;
    for i in 0..19 {
        packed = packed * 256 + text.data[start + i] as Field;
    }
    assert_eq(packed, issued);
}

/// The decoded payload. `covered` is four times the number of its bytes that
/// lie in the hashed blocks. What follows them is the prover's own, so
/// everything read must end before that.
struct Text {
    data: [u8; DATA],
    covered: u32,
}

impl Text {
    fn within(self, end: u32) {
        assert(4 * end <= self.covered);
    }

    /// Requires `name` at `at` and returns the position after it.
    fn after<let N: u32>(self, at: u32, name: [u8; N]) -> u32 {
        for i in 0..N {
            assert(self.data[at + i] == name[i]);
        }
        self.within(at + N);
        at + N
    }

    /// Requires the escaped quote that closes a string.
    fn closes(self, at: u32) {
        let _ = self.after(at, r#"\""#.as_bytes());
    }
}

/// Decodes the base64url text after the dot. The signed text has exactly one
/// dot, and only characters of the alphabet around it.
fn decode(signed: [u8; SIGNED], dot: u32) -> [u8; DATA] {
    assert(signed[dot] == 46);
    let mut padded = [0; SIGNED + CHARS + 1];
    for i in 0..SIGNED {
        padded[i] = signed[i];
    }
    let mut data = [0; DATA];
    for group in 0..CHARS / 4 {
        let mut bits = 0;
        for i in 0..4 {
            bits = bits * 64 + BASE64URL[padded[dot + 1 + 4 * group + i] as u32];
        }
        let bytes: [u8; 3] = bits.to_be_bytes();
        for i in 0..3 {
            data[3 * group + i] = bytes[i];
        }
    }
    data
}

/// The first `len` characters are the company's tax number, or "URP".
fn company(data: [u8; DATA], start: u32, len: u32) -> [u8; GSTIN] {
    let mut out = [0; GSTIN];
    for i in 0..GSTIN {
        if i < len {
            out[i] = data[start + i];
            assert(CAPITAL_OR_DIGIT[out[i] as u32]);
        }
    }
    out
}

global HEX: [bool; 256] = comptime { characters("0123456789abcdef".as_bytes()) };
global AMOUNT: [bool; 256] = comptime { characters("0123456789.".as_bytes()) };
global CAPITAL_OR_DIGIT: [bool; 256] =
    comptime { characters("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ".as_bytes()) };

comptime fn characters<let N: u32>(allowed: [u8; N]) -> [bool; 256] {
    let mut table = [false; 256];
    for c in allowed {
        table[c as u32] = true;
    }
    table
}

global BASE64URL: [Field; 256] = comptime {
    let alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".as_bytes();
    let mut table = [0; 256];
    for i in 0..64 {
        table[alphabet[i] as u32] = i as Field;
    }
    table
};
