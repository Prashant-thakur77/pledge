//! SHA-256 on the compression function that Noir has built in.
use std::hash::sha256_compression;

global START: [u32; 8] = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

/// Hash of the first `count` blocks. The caller has padded the message.
pub fn blocks<let N: u32>(padded: [u8; N], count: u32) -> [u8; 32] {
    assert(count > 0);
    let mut states = [START; N / 64 + 1];
    for i in 0..N / 64 {
        states[i + 1] = sha256_compression(words(padded, 64 * i), states[i]);
    }
    let state = states[count];
    let mut out = [0; 32];
    for i in 0..8 {
        let bytes: [u8; 4] = (state[i] as Field).to_be_bytes();
        for j in 0..4 {
            out[4 * i + j] = bytes[j];
        }
    }
    out
}

/// Hash of `salt` and the first `len` characters of `text`, which are followed
/// by zeros, as two halves of 16 bytes: a field holds at most 31.
pub fn two_parts(salt: [u8; 32], text: [u8; 15], len: u32) -> [Field; 2] {
    let mut padded = [0; 64];
    for i in 0..32 {
        padded[i] = salt[i];
    }
    for i in 0..15 {
        padded[32 + i] = text[i];
    }
    padded[32 + len] = 0x80;
    let bits = 8 * (32 + len);
    padded[62] = (bits / 256) as u8;
    padded[63] = (bits % 256) as u8;
    halves(blocks(padded, 1))
}

pub fn digest_67(text: [u8; 67]) -> [Field; 2] {
    let mut padded = [0; 128];
    for i in 0..67 {
        padded[i] = text[i];
    }
    padded[67] = 0x80;
    padded[126] = 0x02;
    padded[127] = 0x18;
    halves(blocks(padded, 2))
}

fn halves(hash: [u8; 32]) -> [Field; 2] {
    let mut out = [0; 2];
    for i in 0..16 {
        out[0] = out[0] * 256 + hash[i] as Field;
        out[1] = out[1] * 256 + hash[16 + i] as Field;
    }
    out
}

fn words<let N: u32>(bytes: [u8; N], start: u32) -> [u32; 16] {
    let mut out = [0; 16];
    for i in 0..16 {
        let mut word: Field = 0;
        for j in 0..4 {
            word = word * 256 + bytes[start + 4 * i + j] as Field;
        }
        out[i] = word as u32;
    }
    out
}
