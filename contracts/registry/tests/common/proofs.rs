//! `fixtures/proofs.json`: proofs about the signed QR code of synthetic
//! invoices, and about the published sample.
use crate::common::*;
use pledge_registry::*;
use serde_json::Value;
use soroban_sdk::{vec, Bytes, BytesN};
use std::sync::OnceLock;

pub fn proofs() -> &'static Value {
    static P: OnceLock<Value> = OnceLock::new();
    P.get_or_init(|| {
        serde_json::from_str(include_str!("../../../../fixtures/proofs.json")).unwrap()
    })
}

pub fn hex(v: &Value) -> Vec<u8> {
    let s = v.as_str().unwrap();
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}

pub fn claim(w: &World, name: &str) -> ProofClaim {
    let c = &proofs()[name];
    let bytes = |field: &str| Bytes::from_slice(&w.env, &hex(&c[field]));
    let hash = |field: &str| BytesN::from_array(&w.env, &hex(&c[field]).try_into().unwrap());
    ProofClaim {
        kid: bytes("kid"),
        key: hash("key"),
        seller_ref: hash("seller_ref"),
        buyer_ref: hash("buyer_ref"),
        total: bytes("total"),
        issued: bytes("issued"),
        proof: bytes("proof"),
    }
}

pub fn private(w: &World, name: &str) -> Evidence {
    Evidence::IndiaProof(claim(w, name))
}

/// The QR code that the proofs are about.
pub fn public(w: &World) -> Evidence {
    Evidence::IndiaQr(w.bytes(proofs()["token"].as_str().unwrap()))
}

pub fn proof_key(w: &World) -> GovKey {
    GovKey {
        kid: w.bytes(proofs()["kid"].as_str().unwrap()),
        modulus: BytesN::from_array(&w.env, &hex(&proofs()["modulus"]).try_into().unwrap()),
        ..World::key(&w.env)
    }
}

/// A register that knows the key behind the proofs, and the government's.
pub fn world(wasm: Option<&[u8]>) -> World {
    let mut w = wasm.map_or_else(World::new, World::with_wasm);
    let arguments = (&w.config, vec![&w.env, proof_key(&w), nic_key(&w)]);
    w.id = match wasm {
        Some(code) => w.env.register(code, arguments),
        None => w.env.register(Registry, arguments),
    };
    w.reg = RegistryClient::new(&w.env, &w.id);
    w.reg
        .bind(&w.seller, &Jurisdiction::India, &w.hash_id(SELLER_ID));
    w
}
