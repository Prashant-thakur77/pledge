//! Allocation-free verification of compact RS256 signatures (RFC 7515) and
//! strict parsing of the small, flat JSON documents they carry.
//!
//! Nothing here depends on Soroban: SHA-256 is computed by the caller with the
//! host function, and every buffer is owned by the caller.
#![no_std]
#![forbid(unsafe_code)]

pub mod b64url;
pub mod json_min;
pub mod jws;
pub mod rs256;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ParseError {
    /// The caller's buffer is too small for the input.
    TooLong,
    /// Not canonical, unpadded base64url.
    BadBase64,
    /// Not exactly three non-empty dot-separated segments.
    BadJws,
    /// Malformed or unsupported JSON.
    BadJson,
    /// A key we read appears more than once.
    DuplicateKey,
    /// A key we read is absent or has the wrong type.
    MissingKey,
}
