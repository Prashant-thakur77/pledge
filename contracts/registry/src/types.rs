use soroban_sdk::{contracttype, Address, Bytes, BytesN, Map, Symbol};

/// How much of an invoice has been proven, weakest first.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Level {
    /// Only the seller's word.
    Unverified = 0,
    /// The buyer signed for the debt.
    BuyerAcked = 1,
    /// A valid government document number issued to this seller. Amount and
    /// buyer are the seller's statement.
    IssuerSigned = 2,
    /// The government's signature covers parties and amount.
    GovSigned = 3,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Status {
    Registered = 0,
    Pledged = 1,
    PartiallyPaid = 2,
    Paid = 3,
    Disputed = 4,
    /// Closed by the financier, settled outside the registry.
    Released = 5,
    Cancelled = 6,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Jurisdiction {
    India = 0,
    Brazil = 1,
    Any = 2,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Record {
    pub key: BytesN<32>,
    pub level: Level,
    pub jurisdiction: Jurisdiction,
    pub seller: Address,
    /// Hashed tax identifier of the buyer, or hashed account for `BuyerAcked`.
    pub buyer_ref: BytesN<32>,
    /// In hundredths of `currency`.
    pub face: i128,
    pub currency: Symbol,
    /// Unix seconds.
    pub issued: u64,
    /// Unix seconds, stated by the seller except for `BuyerAcked`.
    pub due: u64,
    pub status: Status,
    pub owner: Option<Address>,
    /// Token of the advance and of every payment.
    pub token: Option<Address>,
    pub advance: i128,
    /// Face value in `token`, fixed when the invoice was pledged.
    pub owed: i128,
    pub paid: i128,
    /// SHA-256 of the document or the proof that was checked.
    pub evidence: BytesN<32>,
    /// Signed by a key marked as a test key.
    pub test_key: bool,
    pub registered_ledger: u32,
}

/// Terms on which the seller agrees to hand over the invoice.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ask {
    pub token: Address,
    pub min_advance: i128,
    /// Unix seconds.
    pub expires: u64,
    /// The only account or contract that may take the offer. Required for
    /// `lock`, where the registry does not see the advance being paid.
    pub financier: Option<Address>,
}

/// What a seller submits to register an invoice.
// A contract type cannot hold a `Box`, and only one of these exists at a time.
#[allow(clippy::large_enum_variant)]
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Evidence {
    /// The signed QR code of an Indian e-invoice, as a compact JWS.
    IndiaQr(Bytes),
    BrazilNfe(NfeClaim),
    Unverified(PlainClaim),
    /// The same QR code, proven without showing it.
    IndiaProof(ProofClaim),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NfeClaim {
    /// The 44-character access key.
    pub chave: Bytes,
    pub buyer_ref: BytesN<32>,
    /// In centavos.
    pub face: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlainClaim {
    pub commitment: BytesN<32>,
    pub buyer_ref: BytesN<32>,
    pub face: i128,
    pub currency: Symbol,
}

/// What a seller shows of an e-invoice that stays private, with a proof that a
/// QR code signed by the government says so.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProofClaim {
    /// Identifier of the government key that signed the QR code.
    pub kid: Bytes,
    /// The key that the QR code itself would give the invoice.
    pub key: BytesN<32>,
    /// `sha256(salt || tax identifier)`. The seller's must be bound to its
    /// account. The buyer's salt is a secret of the seller, so the register
    /// records it as a buyer that nobody can look up.
    pub seller_ref: BytesN<32>,
    pub buyer_ref: BytesN<32>,
    /// `TotInvVal` and `IrnDt` as the QR code writes them.
    pub total: Bytes,
    pub issued: Bytes,
    pub proof: Bytes,
}

/// The debt a buyer signs for.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AckClaim {
    pub seller: Address,
    /// Salted hash of the invoice number.
    pub invoice_ref: BytesN<32>,
    pub face: i128,
    pub currency: Symbol,
    pub due: u64,
}

/// What an adapter established about an invoice.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Derived {
    pub key: BytesN<32>,
    pub level: Level,
    pub jurisdiction: Jurisdiction,
    /// Hashed tax identifier of the seller, when the document names one.
    pub seller_ref: Option<BytesN<32>>,
    pub buyer_ref: BytesN<32>,
    pub face: i128,
    pub currency: Symbol,
    pub issued: u64,
    pub evidence: BytesN<32>,
    pub test_key: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Receipt {
    pub key: BytesN<32>,
    pub level: Level,
    pub owner: Address,
    pub advance: i128,
    pub owed: i128,
}

/// A government signing key.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GovKey {
    pub kid: Bytes,
    /// Big-endian RSA-2048 modulus. The exponent is always 65537.
    pub modulus: BytesN<256>,
    /// Required value of the payload's `iss`.
    pub issuer: Bytes,
    /// Period in which the authority signed with this key, Unix seconds.
    pub not_before: u64,
    pub not_after: u64,
    /// A key made for demonstrations. Records signed with it are marked.
    pub test: bool,
}

/// Where the USD price of a currency comes from (SEP-40).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Feed {
    pub oracle: Address,
    pub decimals: u32,
    /// A second contract that must agree with the first.
    pub second: Option<Address>,
    /// The rate is fixed for demonstrations, not a market price.
    pub mock: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TokenInfo {
    /// Currency the token is redeemable for.
    pub currency: Symbol,
    pub decimals: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    /// Proposes keys, settings and upgrades. Has no power over invoices.
    pub steward: Address,
    /// Confirms which account belongs to which tax identifier.
    pub binder: Address,
    /// Decides disputes.
    pub arbiter: Address,
    /// The binder approves demo identifiers without checking them.
    pub mock_binder: bool,
    pub id_salt: BytesN<32>,
    pub feeds: Map<Symbol, Feed>,
    pub tokens: Map<Address, TokenInfo>,
    /// Largest advance, in basis points of the face value.
    pub advance_bps: u32,
    /// Seconds.
    pub max_price_age: u64,
    pub max_deviation_bps: u32,
    /// How many earlier rounds the latest price is compared with.
    pub price_rounds: u32,
    /// Seconds between a proposal and its execution.
    pub timelock: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
// Contract values cannot be boxed, and this one is short-lived.
#[allow(clippy::large_enum_variant)]
pub enum Change {
    AddKey(GovKey),
    SetConfig(Config),
    Upgrade(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Proposal {
    pub change: Change,
    /// Unix seconds.
    pub ready_at: u64,
}
