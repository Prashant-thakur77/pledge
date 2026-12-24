//! RSA-2048 with SHA-256, PKCS #1 v1.5 padding and the exponent 65537.
use bignum::params::BigNumParams;
use bignum::RuntimeBigNum;

/// A 2048-bit number in limbs of 120 bits, lowest first.
pub global LIMBS: u32 = 18;
pub global BYTES: u32 = 256;

/// ASN.1 name of SHA-256 and the length of its output (RFC 8017, 9.2).
global DIGEST_INFO: [u8; 19] = [
    0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05,
    0x00, 0x04, 0x20,
];

/// `reduction` only helps to work out the witness. A wrong one gives no proof.
pub fn verify(
    modulus: [u128; LIMBS],
    reduction: [u128; LIMBS],
    signature: [u8; BYTES],
    hash: [u8; 32],
) {
    let params: BigNumParams<LIMBS, 2048> = BigNumParams::new(false, modulus, reduction);
    // Both conversions refuse numbers that are not below the modulus.
    let signature = RuntimeBigNum::from_be_bytes(params, signature);
    let mut power = signature;
    for _ in 0..16 {
        power = power * power;
    }
    let message = (power * signature).to_be_bytes();

    let mut expected = [0xff; BYTES];
    expected[0] = 0;
    expected[1] = 1;
    expected[BYTES - 52] = 0;
    for i in 0..19 {
        expected[BYTES - 51 + i] = DIGEST_INFO[i];
    }
    for i in 0..32 {
        expected[BYTES - 32 + i] = hash[i];
    }
    assert_eq(message, expected);
}
