//! Code shared by the note, notes and vault contracts. It is a plain library:
//! each contract compiles its own copy, and nothing here is deployed alone.
#![no_std]

pub mod register;
pub mod shares;
pub mod token;
