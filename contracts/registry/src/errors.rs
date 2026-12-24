use soroban_sdk::contracterror;

/// Stable error codes. Codes are never renumbered or reused.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The invoice is already in the registry.
    AlreadyRegistered = 1,
    /// A financier already owns the invoice.
    AlreadyPledged = 2,
    /// The signature does not match the government key.
    BadGovSignature = 3,
    /// No active government key has this identifier.
    UnknownKid = 4,
    /// The key was not in use when the invoice was issued.
    KeyExpired = 5,
    /// The invoice can still be cancelled at the government portal.
    InCancelWindow = 6,
    /// The advance is larger than the invoice itself.
    AmountExceedsSigned = 7,
    /// The advance is larger than the haircut allows.
    AdvanceExceedsQuote = 8,
    /// The invoice is less trusted than the financier asked for.
    LevelTooLow = 9,
    NotOwner = 10,
    NotSeller = 11,
    /// Not a well-formed 44-character NF-e access key.
    BadChave = 12,
    BadCheckDigit = 13,
    OracleStale = 14,
    OracleDeviation = 15,
    /// The buyer disputes the invoice.
    Disputed = 16,
    /// Nothing is owed on the invoice.
    NothingOwed = 17,
    /// The issuer in the document is not bound to this seller.
    SellerNotBound = 18,
    /// Currency, token, key or document type that the registry does not accept.
    Unsupported = 19,
    NotFound = 20,
    /// The seller has not offered the invoice on these terms.
    NotOffered = 21,
    /// The document is malformed or lacks a required field.
    BadDocument = 22,
    /// Zero, negative or too large.
    BadAmount = 23,
    NotBuyer = 24,
    /// The identifier belongs to another account.
    AlreadyBound = 25,
    /// The waiting period of a proposal or a dispute has not ended.
    TimelockActive = 26,
    BadConfig = 27,
    /// The invoice is paid, released or cancelled.
    Closed = 28,
    NotDisputed = 29,
    /// The buyer's one dispute of this invoice is over.
    AlreadyDecided = 30,
    /// The proof does not show what the claim says, under this key.
    BadProof = 31,
    /// The proposal ran out, or a later decision replaced it.
    Superseded = 32,
}
