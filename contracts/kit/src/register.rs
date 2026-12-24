//! How these contracts read and call the register.
//!
//! They declare only the functions they use and read records as maps of named
//! fields, the same way any outside contract does. Reading by name keeps them
//! working if a later register version adds fields, and they share no code
//! with the register, so its deployed version is all they depend on. Every
//! test runs them against the real register, so a renamed or retyped field
//! fails the tests.

use soroban_sdk::{
    contractclient, contracttype, Address, BytesN, Env, Map, Symbol, TryFromVal, Val,
};

/// The part of the register that these contracts call.
#[contractclient(name = "RegisterClient")]
pub trait Register {
    fn record(env: Env, key: BytesN<32>) -> Option<Map<Symbol, Val>>;
    fn offer(env: Env, key: BytesN<32>) -> Option<Map<Symbol, Val>>;
    /// Stops the whole transaction if the invoice cannot be taken.
    fn lock(
        env: Env,
        caller: Address,
        key: BytesN<32>,
        owner: Address,
        advance: i128,
        token: Address,
        min_level: u32,
    ) -> Map<Symbol, Val>;
    fn transfer_pledge(env: Env, owner: Address, key: BytesN<32>, new_owner: Address);
}

/// The register's proof levels.
pub const UNVERIFIED: u32 = 0;
/// The buyer signed for the debt and its due date with its own account.
pub const BUYER_ACKED: u32 = 1;
/// The document number belongs to the seller. The buyer is the seller's word.
pub const ISSUER_SIGNED: u32 = 2;
/// A government signature covers the seller, the buyer and the amount.
pub const GOV_SIGNED: u32 = 3;

/// False if a buyer's reference stands for nobody that can be looked up: a
/// foreign buyer, or one that a private registration hides. The register puts
/// eight zero bytes in front of such a reference, and gives each foreign buyer's
/// invoice its own.
pub fn names_buyer(buyer_ref: &BytesN<32>) -> bool {
    buyer_ref.to_array()[..8] != [0; 8]
}

/// Where an invoice stands in the register. Same numbers as the register's.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Status {
    Registered = 0,
    Pledged = 1,
    PartiallyPaid = 2,
    Paid = 3,
    Disputed = 4,
    Released = 5,
    Cancelled = 6,
}

impl Status {
    /// Paid, released or cancelled: no more money will come through the
    /// register.
    pub fn is_closed(self) -> bool {
        matches!(self, Status::Paid | Status::Released | Status::Cancelled)
    }

    /// Financed, not disputed, and not yet paid in full.
    pub fn is_open(self) -> bool {
        matches!(self, Status::Pledged | Status::PartiallyPaid)
    }

    fn from_u32(n: u32) -> Status {
        match n {
            0 => Status::Registered,
            1 => Status::Pledged,
            2 => Status::PartiallyPaid,
            3 => Status::Paid,
            4 => Status::Disputed,
            5 => Status::Released,
            6 => Status::Cancelled,
            _ => panic!("unknown status"),
        }
    }
}

/// The fields of a register record that these contracts use.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Invoice {
    pub seller: Address,
    /// The buyer's hashed tax number, or its hashed account when the buyer
    /// signed for the debt.
    pub buyer_ref: BytesN<32>,
    pub level: u32,
    pub status: Status,
    pub owner: Option<Address>,
    pub token: Option<Address>,
    /// What the financier paid the seller, in `token`.
    pub advance: i128,
    /// What the buyer owes, in `token`. Zero until the invoice is financed.
    pub owed: i128,
    pub paid: i128,
    /// When the document was issued or the buyer signed, in Unix seconds.
    pub issued: u64,
    /// When it falls due: the seller's word, except at `BUYER_ACKED`.
    pub due: u64,
    /// Signed with a key made for demonstrations.
    pub test_key: bool,
}

/// The seller's offer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Offer {
    pub token: Address,
    pub min_advance: i128,
    pub expires: u64,
    pub financier: Option<Address>,
}

fn field<T: TryFromVal<Env, Val>>(env: &Env, map: &Map<Symbol, Val>, name: &str) -> T {
    let v = map.get(Symbol::new(env, name)).expect("missing field");
    T::try_from_val(env, &v).unwrap_or_else(|_| panic!("bad field"))
}

pub fn invoice(env: &Env, register: &Address, key: &BytesN<32>) -> Option<Invoice> {
    let m = RegisterClient::new(env, register).record(key)?;
    Some(Invoice {
        seller: field(env, &m, "seller"),
        buyer_ref: field(env, &m, "buyer_ref"),
        level: field(env, &m, "level"),
        status: Status::from_u32(field(env, &m, "status")),
        owner: field(env, &m, "owner"),
        token: field(env, &m, "token"),
        advance: field(env, &m, "advance"),
        owed: field(env, &m, "owed"),
        paid: field(env, &m, "paid"),
        issued: field(env, &m, "issued"),
        due: field(env, &m, "due"),
        test_key: field(env, &m, "test_key"),
    })
}

pub fn offer(env: &Env, register: &Address, key: &BytesN<32>) -> Option<Offer> {
    let m = RegisterClient::new(env, register).offer(key)?;
    Some(Offer {
        token: field(env, &m, "token"),
        min_advance: field(env, &m, "min_advance"),
        expires: field(env, &m, "expires"),
        financier: field(env, &m, "financier"),
    })
}

/// Takes the invoice for `owner` and returns what the buyer owes, in `token`.
pub fn lock(
    env: &Env,
    register: &Address,
    key: &BytesN<32>,
    owner: &Address,
    advance: i128,
    token: &Address,
    min_level: u32,
) -> i128 {
    let me = env.current_contract_address();
    let receipt =
        RegisterClient::new(env, register).lock(&me, key, owner, &advance, token, &min_level);
    field(env, &receipt, "owed")
}
