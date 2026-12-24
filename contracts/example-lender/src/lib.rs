//! EXAMPLE: a lending app that buys invoices with its own money, on its own
//! terms, and keeps its own list of what it bought. It knows the register only
//! by the functions declared below and shares no code with it.
//!
//! The same code runs with and without the shared register, so that two copies
//! can show what it changes. [`Terms::shared`] is the only difference. It is
//! read where the app buys an invoice and where it counts what it was paid.
//!
//! The deal: the seller gets the advance now. When the buyer has paid, the app
//! keeps its advance and a fee for each day, and the seller gets the rest. If
//! the buyer is late, the seller can buy the invoice back.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    token::TokenClient, Address, BytesN, Env, Map, Symbol, TryFromVal, Val,
};

/// The part of the register that a lending app needs.
#[contractclient(name = "RegisterClient")]
pub trait Register {
    fn record(env: Env, key: BytesN<32>) -> Option<Map<Symbol, Val>>;
    fn quote_max_advance(env: Env, key: BytesN<32>, token: Address) -> i128;
    fn ask(env: Env, seller: Address, key: BytesN<32>, ask: Option<Ask>);
    /// Takes the invoice for `owner`, or stops the whole transaction.
    fn lock(
        env: Env,
        caller: Address,
        key: BytesN<32>,
        owner: Address,
        advance: i128,
        token: Address,
        min_level: u32,
    ) -> Map<Symbol, Val>;
    fn pay(env: Env, payer: Address, key: BytesN<32>, amount: i128, token: Address) -> i128;
    fn transfer_pledge(env: Env, owner: Address, key: BytesN<32>, new_owner: Address);
}

/// The seller's offer, as the register takes it.
#[contracttype]
pub struct Ask {
    pub token: Address,
    pub min_advance: i128,
    pub expires: u64,
    pub financier: Option<Address>,
}

/// Signed by a government, or by the TEST key that stands in for one on
/// testnet. A real app also refuses a record whose `test_key` is true.
const GOV_SIGNED: u32 = 3;
/// Two of the register's states.
const PAID: u32 = 3;
const CANCELLED: u32 = 6;
const DAY: u64 = 86_400;

// The register's own errors are 1 to 32, so these start above them.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    BadTerms = 101,
    /// This app has already bought the invoice.
    AlreadyBought = 102,
    /// The register has no such invoice.
    NotRegistered = 103,
    /// The caller is not the seller, or no government signed the invoice.
    NotProven = 104,
    /// The advance would be larger than the app allows.
    TooLarge = 105,
    /// The app holds no open deal on this invoice.
    NoDeal = 106,
    /// The buyer has not paid this app in full.
    NotPaid = 107,
    /// The invoice is already due.
    AlreadyDue = 108,
    /// The app would pay less than the seller accepts.
    TooSmall = 109,
}

/// Fixed when the app is deployed.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Terms {
    /// Puts money in and takes it out.
    pub manager: Address,
    pub register: Address,
    pub token: Address,
    /// Take the invoice in the shared register before paying for it.
    pub shared: bool,
    /// The price of the money for 30 days, in basis points of the advance.
    pub fee_bps: u32,
    /// Largest advance on one invoice.
    pub max_advance: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Deal {
    pub seller: Address,
    pub advance: i128,
    /// When the app paid the advance, in Unix seconds.
    pub since: u64,
    pub open: bool,
}

/// How many invoices the app has bought, and for how much in all.
#[contracttype]
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Book {
    pub deals: u32,
    pub advanced: i128,
}

#[contracttype]
enum Key {
    Terms,
    Book,
    Deal(BytesN<32>),
}

#[contractevent]
pub struct Bought {
    #[topic]
    pub key: BytesN<32>,
    pub seller: Address,
    pub advance: i128,
}

/// The deal is over: `fee` is what the app earned, `rest` what the seller got.
#[contractevent]
pub struct Closed {
    #[topic]
    pub key: BytesN<32>,
    pub fee: i128,
    pub rest: i128,
}

#[contract]
pub struct Lender;

#[contractimpl]
impl Lender {
    pub fn __constructor(env: Env, terms: Terms) -> Result<(), Error> {
        if terms.max_advance <= 0 || terms.fee_bps > 10_000 {
            return Err(Error::BadTerms);
        }
        env.storage().instance().set(&Key::Terms, &terms);
        Ok(())
    }

    /// Buys an invoice from its seller and pays the advance, which is returned.
    /// The seller accepts nothing below `min_advance`.
    pub fn sell(
        env: Env,
        seller: Address,
        key: BytesN<32>,
        min_advance: i128,
    ) -> Result<i128, Error> {
        seller.require_auth();
        let t = Self::terms(env.clone());
        let app = env.current_contract_address();
        let now = env.ledger().timestamp();

        // The app's own list. It cannot know what other apps have bought.
        if Self::deal(env.clone(), key.clone()).is_some() {
            return Err(Error::AlreadyBought);
        }
        // What the government's signature proves. An app without the register
        // would have to check that signature itself, and would learn no more.
        let register = RegisterClient::new(&env, &t.register);
        let r = register.record(&key).ok_or(Error::NotRegistered)?;
        if field::<Address>(&env, &r, "seller") != seller
            || field::<u32>(&env, &r, "level") < GOV_SIGNED
        {
            return Err(Error::NotProven);
        }
        let due: u64 = field(&env, &r, "due");
        if due <= now {
            return Err(Error::AlreadyDue);
        }
        let advance = register.quote_max_advance(&key, &t.token);
        if advance > t.max_advance {
            return Err(Error::TooLarge);
        }
        if advance < min_advance {
            return Err(Error::TooSmall);
        }

        if t.shared {
            // The seller names this app, and the app takes the invoice. If
            // anyone else has it, everything in this transaction is undone.
            // The seller's signature covers this offer word for word, so it
            // holds nothing that can change between signing and now, such as
            // the time or the exchange rate.
            let ask = Ask {
                token: t.token.clone(),
                min_advance,
                expires: due,
                financier: Some(app.clone()),
            };
            register.ask(&seller, &key, &Some(ask));
            register.lock(&app, &key, &app, &advance, &t.token, &GOV_SIGNED);
        }

        TokenClient::new(&env, &t.token).transfer(&app, &seller, &advance);
        let mut book = Self::book(env.clone());
        book.deals += 1;
        book.advanced += advance;
        env.storage().instance().set(&Key::Book, &book);
        let deal = Deal {
            seller: seller.clone(),
            advance,
            since: now,
            open: true,
        };
        env.storage()
            .persistent()
            .set(&Key::Deal(key.clone()), &deal);
        Bought {
            key,
            seller,
            advance,
        }
        .publish(&env);
        Ok(advance)
    }

    /// The buyer pays what is left of the invoice, and the money is shared out
    /// in the same transaction. A payment made at the register works too, and
    /// then someone calls [`settle`](Lender::settle).
    pub fn pay(env: Env, payer: Address, key: BytesN<32>) -> Result<i128, Error> {
        payer.require_auth();
        let t = Self::terms(env.clone());
        RegisterClient::new(&env, &t.register).pay(&payer, &key, &i128::MAX, &t.token);
        Self::settle(env, key)
    }

    /// Shares out a paid invoice: the app keeps its advance and fee, and the
    /// seller gets the rest, which is returned. Anyone may call it, so the
    /// seller can stop the fee as soon as the buyer has paid.
    pub fn settle(env: Env, key: BytesN<32>) -> Result<i128, Error> {
        let (deal, r) = open_deal(&env, &key)?;
        let received = received(&env, &r)
            .filter(|_| field::<u32>(&env, &r, "status") == PAID)
            .ok_or(Error::NotPaid)?;
        let fee = fee(&env, &deal).min(received - deal.advance);
        let rest = received - deal.advance - fee;
        close(&env, key, deal.clone(), fee, rest);
        if rest > 0 {
            let app = env.current_contract_address();
            token(&env).transfer(&app, &deal.seller, &rest);
        }
        Ok(rest)
    }

    /// The seller takes the invoice back, for example when the buyer is late.
    /// It returns the advance with the fee so far, less what the buyer paid,
    /// and later payments go to the seller. Returns the price.
    pub fn buy_back(env: Env, key: BytesN<32>) -> Result<i128, Error> {
        let (deal, r) = open_deal(&env, &key)?;
        deal.seller.require_auth();
        let received = received(&env, &r);
        let fee = fee(&env, &deal);
        let price = deal.advance + fee - received.unwrap_or(0);
        let app = env.current_contract_address();
        close(&env, key.clone(), deal.clone(), fee, (-price).max(0));
        match price {
            1.. => token(&env).transfer(&deal.seller, &app, &price),
            0 => {}
            // The buyer had paid more than the app was owed.
            _ => token(&env).transfer(&app, &deal.seller, &-price),
        }
        // The buyer owes nothing on a cancelled invoice, so nothing is left to hand over.
        if received.is_some() && field::<u32>(&env, &r, "status") != CANCELLED {
            RegisterClient::new(&env, &Self::terms(env.clone()).register).transfer_pledge(
                &app,
                &key,
                &deal.seller,
            );
        }
        Ok(price)
    }

    pub fn withdraw(env: Env, to: Address, amount: i128) {
        Self::terms(env.clone()).manager.require_auth();
        token(&env).transfer(&env.current_contract_address(), &to, &amount);
    }

    pub fn terms(env: Env) -> Terms {
        env.storage().instance().get(&Key::Terms).unwrap()
    }

    pub fn book(env: Env) -> Book {
        env.storage().instance().get(&Key::Book).unwrap_or_default()
    }

    pub fn deal(env: Env, key: BytesN<32>) -> Option<Deal> {
        env.storage().persistent().get(&Key::Deal(key))
    }

    /// The fee that the app would take now.
    pub fn fee_now(env: Env, key: BytesN<32>) -> Result<i128, Error> {
        Ok(fee(&env, &open_deal(&env, &key)?.0))
    }
}

fn token(env: &Env) -> TokenClient<'_> {
    TokenClient::new(env, &Lender::terms(env.clone()).token)
}

/// An open deal of this app, with what the register says about its invoice.
fn open_deal(env: &Env, key: &BytesN<32>) -> Result<(Deal, Map<Symbol, Val>), Error> {
    let deal = Lender::deal(env.clone(), key.clone())
        .filter(|d| d.open)
        .ok_or(Error::NoDeal)?;
    let register = RegisterClient::new(env, &Lender::terms(env.clone()).register);
    let r = register.record(key).ok_or(Error::NotRegistered)?;
    Ok((deal, r))
}

/// What the buyer has paid to this app, or nothing if the app does not own the
/// invoice in the register. That is how an app that does not use it loses.
///
/// `paid` counts every payment on the invoice, also those to earlier owners.
/// It is what this app received only because the app was the first owner: it
/// took the invoice itself. An app that did not could be handed the invoice
/// later, after others were paid.
fn received(env: &Env, r: &Map<Symbol, Val>) -> Option<i128> {
    let owner: Option<Address> = field(env, r, "owner");
    let mine = owner == Some(env.current_contract_address());
    (mine && Lender::terms(env.clone()).shared).then(|| field(env, r, "paid"))
}

/// Every day that has begun counts.
fn fee(env: &Env, deal: &Deal) -> i128 {
    let days = (env.ledger().timestamp() - deal.since) / DAY + 1;
    let bps = Lender::terms(env.clone()).fee_bps;
    deal.advance * bps as i128 * days as i128 / (30 * 10_000)
}

fn close(env: &Env, key: BytesN<32>, deal: Deal, fee: i128, rest: i128) {
    let done = Deal {
        open: false,
        ..deal
    };
    env.storage()
        .persistent()
        .set(&Key::Deal(key.clone()), &done);
    Closed { key, fee, rest }.publish(env);
}

fn field<T: TryFromVal<Env, Val>>(env: &Env, map: &Map<Symbol, Val>, name: &str) -> T {
    let v = map.get(Symbol::new(env, name)).unwrap();
    T::try_from_val(env, &v).unwrap_or_else(|_| panic!("bad field"))
}
