//! Real ML-DSA-44 keys and signatures, and signed authorisations for them.
#![allow(dead_code)]
use ml_dsa::{MlDsa44, SigningKey, B32};
use soroban_sdk::{
    xdr::{
        self, HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs, Limits,
        ScSymbol, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, TryFromVal, Val, Vec,
};

pub use pq_account::{PUBLIC_KEY_LEN, SIGNATURE_LEN};

pub struct Key(SigningKey<MlDsa44>);

impl Key {
    /// FIPS 204 key generation from a 32-byte seed.
    pub fn from_seed(seed: [u8; 32]) -> Self {
        Key(SigningKey::from_seed(&B32::from(seed)))
    }

    pub fn public(&self, env: &Env) -> BytesN<PUBLIC_KEY_LEN> {
        let encoded = self.0.as_ref().encode();
        BytesN::from_array(env, &encoded.as_slice().try_into().unwrap())
    }

    /// Deterministic signing with an empty context, as the account expects.
    pub fn sign(&self, env: &Env, message: &[u8]) -> BytesN<SIGNATURE_LEN> {
        let sig = self
            .0
            .expanded_key()
            .sign_deterministic(message, &[])
            .unwrap()
            .encode();
        BytesN::from_array(env, &sig.as_slice().try_into().unwrap())
    }
}

/// A signed authorisation by `account` for one call, as a wallet would send it.
pub fn entry(
    env: &Env,
    account: &Address,
    contract: &Address,
    name: &str,
    args: Vec<Val>,
    nonce: i64,
    key: &Key,
) -> SorobanAuthorizationEntry {
    let args: std::vec::Vec<ScVal> = args
        .iter()
        .map(|v| ScVal::try_from_val(env, &v).unwrap())
        .collect();
    let invocation = SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: contract.into(),
            function_name: ScSymbol(name.try_into().unwrap()),
            args: args.try_into().unwrap(),
        }),
        sub_invocations: VecM::default(),
    };
    let expiration = env.ledger().sequence() + 100;
    let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
        network_id: xdr::Hash(env.ledger().network_id().to_array()),
        nonce,
        signature_expiration_ledger: expiration,
        invocation: invocation.clone(),
    })
    .to_xdr(Limits::none())
    .unwrap();
    let payload = env.crypto().sha256(&Bytes::from_slice(env, &preimage));
    let signature = key.sign(env, &payload.to_array());
    SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: account.into(),
            nonce,
            signature_expiration_ledger: expiration,
            signature: ScVal::try_from_val(env, &signature.to_val()).unwrap(),
        }),
        root_invocation: invocation,
    }
}
