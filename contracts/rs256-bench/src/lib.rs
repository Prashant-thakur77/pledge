//! Isolates the cost of the pieces of a government-signature check so that
//! `eval/bench_rs256.ts` can meter each of them on a real network.
#![no_std]
use pledge_crypto::{b64url, json_min, jws, rs256};
use soroban_sdk::{contract, contractimpl, Bytes, BytesN, Env};

const MAX: usize = 1536;

#[contract]
pub struct Bench;

fn load<'a>(jwt: &Bytes, buf: &'a mut [u8; MAX]) -> &'a [u8] {
    let b = &mut buf[..jwt.len() as usize];
    jwt.copy_into_slice(b);
    b
}

#[contractimpl]
impl Bench {
    /// Invocation overhead only, the zero point for the other numbers.
    pub fn baseline(_env: Env, jwt: Bytes, _n: BytesN<256>) -> bool {
        !jwt.is_empty()
    }

    /// Hash, decode the signature and verify with `crypto-bigint`.
    pub fn verify(env: Env, jwt: Bytes, n: BytesN<256>) -> bool {
        Self::check(&env, &jwt, &n, rs256::verify)
    }

    /// The same with the 32-bit routine.
    pub fn verify_limb32(env: Env, jwt: Bytes, n: BytesN<256>) -> bool {
        Self::check(&env, &jwt, &n, rs256::verify_limb32)
    }

    /// Verify, then decode the payload and read the fields a record needs.
    pub fn verify_parse(env: Env, jwt: Bytes, n: BytesN<256>) -> i128 {
        assert!(Self::check(&env, &jwt, &n, rs256::verify));
        let (mut buf, mut a, mut b) = ([0u8; MAX], [0u8; MAX], [0u8; MAX]);
        let p = jws::split(load(&jwt, &mut buf)).unwrap();
        jws::rs256_kid(p.header, &mut a).unwrap();
        let len = b64url::decode(p.payload, &mut a).unwrap();
        let [_, data] = json_min::members(&a[..len], ["iss", "data"]).unwrap();
        let json_min::Value::Str { raw, .. } = data else {
            panic!()
        };
        let len = json_min::unescape(raw, &mut b).unwrap();
        let [_, _, value, _, _] = json_min::members(
            &b[..len],
            ["SellerGstin", "BuyerGstin", "TotInvVal", "Irn", "IrnDt"],
        )
        .unwrap();
        json_min::minor_units(value).unwrap()
    }
}

impl Bench {
    fn check(
        env: &Env,
        jwt: &Bytes,
        n: &BytesN<256>,
        f: fn(&[u8; 256], &[u8; 256], &[u8; 32]) -> bool,
    ) -> bool {
        let mut buf = [0u8; MAX];
        let p = jws::split(load(jwt, &mut buf)).unwrap();
        let mut sig = [0u8; 256];
        assert_eq!(b64url::decode(p.signature, &mut sig), Ok(256));
        let digest = env.crypto().sha256(&jwt.slice(0..p.signed_len as u32));
        f(&n.to_array(), &sig, &digest.to_array())
    }
}
