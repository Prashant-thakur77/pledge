//! Feeds correctly signed but arbitrary documents, raw tokens and access keys
//! to the contract. Errors are fine, panics are not.
#![no_main]
#[path = "../../contracts/registry/tests/common/mod.rs"]
mod common;
use common::*;
use libfuzzer_sys::fuzz_target;
use pledge_registry::*;
use soroban_sdk::{Bytes, BytesN};

fuzz_target!(|input: (u8, &[u8])| {
    let w = World::new();
    let (kind, data) = input;
    let text = String::from_utf8_lossy(data);
    let evidence = match kind % 4 {
        0 => Evidence::IndiaQr(Bytes::from_slice(&w.env, data)),
        1 => Evidence::IndiaQr(w.bytes(&Qr::default().sign_document(&text))),
        2 => Evidence::IndiaQr(w.bytes(&jws(&Qr::default().header, &text))),
        _ => Evidence::BrazilNfe(NfeClaim {
            chave: Bytes::from_slice(&w.env, data),
            buyer_ref: BytesN::from_array(&w.env, &[0; 32]),
            face: 1,
        }),
    };
    if let Err(e) = w.reg.try_inspect(&w.seller, &evidence) {
        assert!(e.is_ok(), "trapped instead of returning an error: {e:?}");
    }
});
