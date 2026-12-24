#![allow(dead_code)]
pub mod model;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use mock_oracle::{MockOracle, MockOracleClient};
use pledge_registry::*;
use rsa::{
    pkcs1v15::SigningKey,
    pkcs8::DecodePublicKey,
    signature::{SignatureEncoding, Signer},
    traits::PublicKeyParts,
    RsaPrivateKey, RsaPublicKey,
};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    map, symbol_short,
    testutils::{Address as _, EnvTestConfig, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Bytes, BytesN, Env, String, Symbol,
};
use std::sync::OnceLock;

/// 17 December 2026, 00:00 UTC.
pub const NOW: u64 = 1_797_465_600;
pub const DAY: u64 = 86_400;
pub const UNIT: i128 = 10_000_000;
pub const SELLER_ID: &str = "29AAAAA0000A1ZT";
pub const BUYER_ID: &str = "27BBBBB0000B1ZT";
pub const TEST_KID: &str = "TEST-KEY-1";

pub const NIC_SAMPLE: &str = include_str!("../../../../fixtures/in/nic_published_sample.jwt");
const NIC_KEY: &str = include_str!("../../../../fixtures/in/keys/nic_irp1_4DE1544A.pem");

pub fn nic_key(w: &World) -> GovKey {
    let n = RsaPublicKey::from_public_key_pem(NIC_KEY)
        .unwrap()
        .n()
        .to_bytes_be();
    GovKey {
        kid: w.bytes("4DE1544AE695BDC84EC7BC12F2F57F813F44E301"),
        modulus: BytesN::from_array(&w.env, &n.try_into().unwrap()),
        issuer: w.bytes("NIC"),
        not_before: 1_725_840_000, // September 2024
        not_after: 1_780_444_800,  // 3 June 2026
        test: false,
    }
}

pub fn test_key() -> &'static RsaPrivateKey {
    static K: OnceLock<RsaPrivateKey> = OnceLock::new();
    K.get_or_init(|| RsaPrivateKey::new(&mut rand::thread_rng(), 2048).unwrap())
}

pub fn modulus(key: &RsaPrivateKey) -> [u8; 256] {
    key.n().to_bytes_be().try_into().unwrap()
}

/// Signs a compact JWS over raw header and payload text.
pub fn jws(header: &str, payload: &str) -> std::string::String {
    jws_by(test_key(), header, payload)
}

pub fn jws_by(key: &RsaPrivateKey, header: &str, payload: &str) -> std::string::String {
    let signed = format!(
        "{}.{}",
        URL_SAFE_NO_PAD.encode(header),
        URL_SAFE_NO_PAD.encode(payload)
    );
    let s = SigningKey::<Sha256>::new(key.clone()).sign(signed.as_bytes());
    format!("{signed}.{}", URL_SAFE_NO_PAD.encode(s.to_bytes()))
}

#[derive(Clone)]
pub struct Qr {
    pub header: std::string::String,
    pub issuer: &'static str,
    pub seller: &'static str,
    pub buyer: &'static str,
    pub kind: &'static str,
    pub total: std::string::String,
    pub number: u32,
    pub issued: &'static str,
}

impl Default for Qr {
    fn default() -> Self {
        Qr {
            header: format!(r#"{{"alg":"RS256","kid":"{TEST_KID}","typ":"JWT"}}"#),
            issuer: "TEST",
            seller: SELLER_ID,
            buyer: BUYER_ID,
            kind: "INV",
            total: "100000.00".into(),
            number: 1,
            issued: "2026-12-10 10:00:00",
        }
    }
}

impl Qr {
    pub fn irn(&self) -> std::string::String {
        Sha256::digest(format!("{}{}", self.seller, self.number))
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect()
    }

    pub fn document(&self) -> std::string::String {
        format!(
            r#"{{"SellerGstin":"{}","BuyerGstin":"{}","DocNo":"INV/{}","DocTyp":"{}","DocDt":"10/12/2026","TotInvVal":{},"ItemCnt":1,"MainHsnCode":"9983","Irn":"{}","IrnDt":"{}"}}"#,
            self.seller,
            self.buyer,
            self.number,
            self.kind,
            self.total,
            self.irn(),
            self.issued
        )
    }

    pub fn sign(&self) -> std::string::String {
        self.sign_document(&self.document())
    }

    pub fn sign_document(&self, document: &str) -> std::string::String {
        let data = document.replace('"', "\\\"");
        jws(
            &self.header,
            &format!(r#"{{"iss":"{}","data":"{data}"}}"#, self.issuer),
        )
    }
}

/// Appends the check digit, computed the long way round as a cross-check.
pub fn chave(body: &str) -> std::string::String {
    let weights = "4329876543298765432987654329876543298765432";
    let sum: u32 = body
        .chars()
        .zip(weights.chars())
        .map(|(c, w)| (c as u32 - 48) * w.to_digit(10).unwrap())
        .sum();
    let r = sum % 11;
    format!("{body}{}", if r < 2 { 0 } else { 11 - r })
}

pub const BODY: &str = "3524011111111100019155001000000123100000042"; // 43 digits

pub struct World {
    pub env: Env,
    pub id: Address,
    pub reg: RegistryClient<'static>,
    pub oracle: MockOracleClient<'static>,
    pub config: Config,
    pub usdc: Address,
    pub eurc: Address,
    pub seller: Address,
    pub buyer: Address,
    pub factor: Address,
    pub other: Address,
}

impl World {
    pub fn new() -> Self {
        Self::deploy(None)
    }

    /// Runs the compiled contract in place of the one built into the test.
    pub fn with_wasm(wasm: &[u8]) -> Self {
        Self::deploy(Some(wasm))
    }

    fn deploy(wasm: Option<&[u8]>) -> Self {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: wasm.is_none(),
        });
        env.mock_all_auths();
        env.ledger().with_mut(|l| {
            l.timestamp = NOW;
            l.sequence_number = 1000;
            l.max_entry_ttl = 3_110_400;
            l.min_persistent_entry_ttl = 2_073_600;
        });
        let admin = Address::generate(&env);
        let usdc = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let eurc = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let oracle = MockOracleClient::new(&env, &env.register(MockOracle, (&admin,)));
        for (code, price) in [
            (symbol_short!("INR"), 1_200_000_000_000),
            (symbol_short!("BRL"), 17_000_000_000_000),
            (symbol_short!("EUR"), 110_000_000_000_000i128),
        ] {
            oracle.set_fixed(&mock_oracle::Asset::Other(code), &price);
        }
        let feed = Feed {
            oracle: oracle.address.clone(),
            decimals: 14,
            second: None,
            mock: true,
        };
        let token = |currency| TokenInfo {
            currency,
            decimals: 7,
        };
        let config = Config {
            steward: Address::generate(&env),
            binder: Address::generate(&env),
            arbiter: Address::generate(&env),
            mock_binder: true,
            id_salt: BytesN::from_array(&env, &[7; 32]),
            feeds: map![
                &env,
                (symbol_short!("INR"), feed.clone()),
                (symbol_short!("BRL"), feed.clone()),
                (symbol_short!("EUR"), feed)
            ],
            tokens: map![
                &env,
                (usdc.clone(), token(symbol_short!("USD"))),
                (eurc.clone(), token(symbol_short!("EUR")))
            ],
            advance_bps: 8_000,
            max_price_age: 900,
            max_deviation_bps: 500,
            price_rounds: 3,
            timelock: 2 * DAY,
        };
        let arguments = (&config, vec![&env, Self::key(&env)]);
        let id = match wasm {
            Some(code) => env.register(code, arguments),
            None => env.register(Registry, arguments),
        };
        let w = World {
            reg: RegistryClient::new(&env, &id),
            seller: Address::generate(&env),
            buyer: Address::generate(&env),
            factor: Address::generate(&env),
            other: Address::generate(&env),
            env,
            id,
            oracle,
            config,
            usdc,
            eurc,
        };
        for who in [&w.factor, &w.other, &w.buyer] {
            StellarAssetClient::new(&w.env, &w.usdc).mint(who, &(1_000_000 * UNIT));
            StellarAssetClient::new(&w.env, &w.eurc).mint(who, &(1_000_000 * UNIT));
        }
        w.reg
            .bind(&w.seller, &Jurisdiction::India, &w.hash_id(SELLER_ID));
        w
    }

    pub fn key(env: &Env) -> GovKey {
        GovKey {
            kid: Bytes::from_slice(env, TEST_KID.as_bytes()),
            modulus: BytesN::from_array(env, &modulus(test_key())),
            issuer: Bytes::from_slice(env, b"TEST"),
            not_before: NOW - 365 * DAY,
            not_after: NOW + 365 * DAY,
            test: true,
        }
    }

    pub fn hash_id(&self, id: &str) -> BytesN<32> {
        let mut b = Bytes::from(&self.config.id_salt);
        b.extend_from_slice(id.as_bytes());
        self.env.crypto().sha256(&b).into()
    }

    pub fn bytes(&self, s: &str) -> Bytes {
        Bytes::from_slice(&self.env, s.as_bytes())
    }

    pub fn qr(&self, qr: &Qr) -> Evidence {
        Evidence::IndiaQr(self.bytes(&qr.sign()))
    }

    pub fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(who)
    }

    pub fn ack(&self, n: u8, face: i128) -> BytesN<32> {
        self.reg.ack(&self.buyer, &self.claim(n, face))
    }

    pub fn claim(&self, n: u8, face: i128) -> AckClaim {
        AckClaim {
            seller: self.seller.clone(),
            invoice_ref: BytesN::from_array(&self.env, &[n; 32]),
            face,
            currency: symbol_short!("USD"),
            due: NOW + 60 * DAY,
        }
    }

    pub fn terms(&self, min_advance: i128) -> Option<Ask> {
        Some(Ask {
            token: self.usdc.clone(),
            min_advance,
            expires: NOW + 7 * DAY,
            financier: None,
        })
    }

    /// A 1,000 USD invoice that the buyer acknowledged and the seller offers.
    pub fn offered(&self) -> BytesN<32> {
        let key = self.ack(1, 100_000);
        self.reg.ask(&self.seller, &key, &self.terms(UNIT));
        key
    }

    /// The same, pledged to `factor` for 800 USDC.
    pub fn pledged(&self) -> BytesN<32> {
        let key = self.offered();
        self.reg.pledge(
            &self.factor,
            &key,
            &(800 * UNIT),
            &self.usdc,
            &Level::BuyerAcked,
        );
        key
    }

    /// An invoice that rests on nobody's word but `seller`'s, "owed" by
    /// `buyer_ref` and financed by `factor` for one stroop.
    pub fn self_dealt(
        &self,
        seller: &Address,
        factor: &Address,
        n: u8,
        buyer_ref: &BytesN<32>,
        usd: i128,
        due: u64,
    ) -> BytesN<32> {
        let claim = PlainClaim {
            commitment: BytesN::from_array(&self.env, &[n; 32]),
            buyer_ref: buyer_ref.clone(),
            face: usd * 100,
            currency: symbol_short!("USD"),
        };
        let key = self
            .reg
            .register(seller, &Evidence::Unverified(claim), &due);
        let mut ask = self.terms(1).unwrap();
        ask.expires = self.env.ledger().timestamp() + DAY;
        self.reg.ask(seller, &key, &Some(ask));
        self.reg
            .pledge(factor, &key, &1, &self.usdc, &Level::Unverified);
        key
    }

    pub fn symbol(&self, s: &str) -> Symbol {
        Symbol::new(&self.env, s)
    }

    pub fn string(&self, s: &str) -> String {
        String::from_str(&self.env, s)
    }
}
