use crate::types::{Jurisdiction, Level, Status};
use soroban_sdk::{contractevent, Address, Bytes, BytesN, Symbol};

#[contractevent]
pub struct Registered {
    #[topic]
    pub key: BytesN<32>,
    #[topic]
    pub seller: Address,
    pub level: Level,
    pub jurisdiction: Jurisdiction,
    pub face: i128,
    pub currency: Symbol,
    pub test_key: bool,
}

/// The seller made an offer, or withdrew it when `open` is false.
#[contractevent]
pub struct Asked {
    #[topic]
    pub key: BytesN<32>,
    pub open: bool,
}

#[contractevent]
pub struct Pledged {
    #[topic]
    pub key: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub advance: i128,
    pub owed: i128,
    pub token: Address,
    /// The advance was paid by the calling contract, not by the registry.
    pub external: bool,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub key: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub payer: Address,
    pub amount: i128,
    pub total_paid: i128,
}

#[contractevent]
pub struct Transferred {
    #[topic]
    pub key: BytesN<32>,
    pub from: Address,
    pub to: Address,
}

#[contractevent]
pub struct Closed {
    #[topic]
    pub key: BytesN<32>,
    pub status: Status,
}

#[contractevent]
pub struct Contested {
    #[topic]
    pub key: BytesN<32>,
    pub buyer: Address,
    pub reason: Symbol,
}

#[contractevent]
pub struct Resolved {
    #[topic]
    pub key: BytesN<32>,
    pub status: Status,
}

#[contractevent]
pub struct Bound {
    #[topic]
    pub id: BytesN<32>,
    pub account: Option<Address>,
}

#[contractevent]
pub struct Proposed {
    #[topic]
    pub id: u32,
    pub ready_at: u64,
}

#[contractevent]
pub struct Executed {
    #[topic]
    pub id: u32,
}

#[contractevent]
pub struct KeyRevoked {
    #[topic]
    pub kid: Bytes,
}
