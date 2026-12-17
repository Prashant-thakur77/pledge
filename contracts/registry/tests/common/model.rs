//! A simple model of the registry that checks its invariants after each step.
//! Shared by the property tests and the fuzzer.
use super::*;

pub const INVOICES: u8 = 4;

#[derive(Clone, Debug)]
pub enum Op {
    Ack {
        n: u8,
        face: i128,
    },
    Plain {
        n: u8,
        face: i128,
    },
    Nfe {
        n: u8,
        face: i128,
    },
    Ask {
        n: u8,
        by: u8,
        min: i128,
        named: Option<u8>,
    },
    Unask {
        n: u8,
    },
    Pledge {
        n: u8,
        by: u8,
        advance: i128,
        level: u8,
    },
    Lock {
        n: u8,
        by: u8,
        owner: u8,
        advance: i128,
    },
    Pay {
        n: u8,
        by: u8,
        amount: i128,
    },
    Transfer {
        n: u8,
        by: u8,
        to: u8,
    },
    Release {
        n: u8,
        by: u8,
    },
    Cancel {
        n: u8,
        by: u8,
    },
    Dispute {
        n: u8,
        by: u8,
    },
    Resolve {
        n: u8,
        upheld: bool,
    },
    /// As if 30 days had gone by since every dispute.
    Lapse {
        n: u8,
    },
}

/// Access keys of four invoices by one company.
pub const CHAVES: [&str; INVOICES as usize] = [
    "35240111111111000191550010000000011000000425",
    "35240111111111000191550010000000021000000422",
    "35240111111111000191550010000000031000000420",
    "35240111111111000191550010000000041000000427",
];

pub struct Model {
    pub w: World,
    who: [Address; 4],
    keys: Vec<Option<BytesN<32>>>,
    last: Vec<Option<Record>>,
    supply: i128,
}

impl Model {
    pub fn new() -> Self {
        let w = World::new();
        let issuer = w.hash_id(&CHAVES[0][6..20]);
        w.reg.bind(&w.seller, &Jurisdiction::Brazil, &issuer);
        let who = [
            w.seller.clone(),
            w.buyer.clone(),
            w.factor.clone(),
            w.other.clone(),
        ];
        let supply = Self::total(&w, &who);
        let n = INVOICES as usize * 3;
        Model {
            w,
            who,
            keys: std::vec![None; n],
            last: std::vec![None; n],
            supply,
        }
    }

    fn total(w: &World, who: &[Address]) -> i128 {
        who.iter().map(|a| w.balance(a)).sum()
    }

    pub fn apply(&mut self, op: &Op) {
        let w = &self.w;
        let a = |i: u8| &self.who[i as usize];
        // Invoices 0 to 3 are acknowledged, 4 to 7 unverified and 8 to 11
        // Brazilian; operations reach the first of the three that exists.
        let find = |n: u8| {
            let i = n as usize;
            self.keys[i]
                .clone()
                .or(self.keys[i + INVOICES as usize].clone())
                .or(self.keys[i + 2 * INVOICES as usize].clone())
                .unwrap_or(BytesN::from_array(&w.env, &[0; 32]))
        };
        match op.clone() {
            Op::Ack { n, face } => {
                if let Ok(Ok(k)) = w.reg.try_ack(a(1), &w.claim(n, face)) {
                    assert!(self.keys[n as usize].is_none(), "I7: key reused");
                    self.keys[n as usize] = Some(k);
                }
            }
            Op::Plain { n, face } => {
                let i = (n + INVOICES) as usize;
                let h = BytesN::from_array(&w.env, &[n; 32]);
                let c = PlainClaim {
                    commitment: h.clone(),
                    buyer_ref: h,
                    face,
                    currency: symbol_short!("USD"),
                };
                if let Ok(Ok(k)) = w.reg.try_register(a(0), &Evidence::Unverified(c), &0) {
                    assert!(self.keys[i].is_none(), "I7: key reused");
                    self.keys[i] = Some(k);
                }
            }
            Op::Nfe { n, face } => {
                let i = (n + 2 * INVOICES) as usize;
                let claim = NfeClaim {
                    chave: w.bytes(CHAVES[n as usize]),
                    buyer_ref: BytesN::from_array(&w.env, &[n; 32]),
                    face,
                };
                if let Ok(Ok(k)) = w.reg.try_register(a(0), &Evidence::BrazilNfe(claim), &0) {
                    assert!(self.keys[i].is_none(), "I7: key reused");
                    self.keys[i] = Some(k);
                }
            }
            Op::Ask { n, by, min, named } => {
                let ask = Ask {
                    financier: named.map(|i| a(i).clone()),
                    ..w.terms(min).unwrap()
                };
                let _ = w.reg.try_ask(a(by), &find(n), &Some(ask));
            }
            Op::Unask { n } => {
                let _ = w.reg.try_ask(a(0), &find(n), &None);
            }
            Op::Pledge {
                n,
                by,
                advance,
                level,
            } => {
                let k = find(n);
                let (quote, offer) = (w.reg.try_quote_max_advance(&k, &w.usdc), w.reg.offer(&k));
                let level =
                    [Level::Unverified, Level::BuyerAcked, Level::IssuerSigned][level as usize];
                if w.reg
                    .try_pledge(a(by), &k, &advance, &w.usdc, &level)
                    .is_ok()
                {
                    assert!(advance <= quote.unwrap().unwrap(), "I5: above the quote");
                    let offer = offer.expect("I5: pledged without an offer");
                    assert!(advance >= offer.min_advance);
                    assert!(offer.financier.is_none_or(|f| f == *a(by)));
                    assert!(w.reg.level_of(&k).unwrap() >= level);
                }
            }
            Op::Lock {
                n,
                by,
                owner,
                advance,
            } => {
                let k = find(n);
                let offer = w.reg.offer(&k);
                if w.reg
                    .try_lock(a(by), &k, a(owner), &advance, &w.usdc, &Level::Unverified)
                    .is_ok()
                {
                    assert_eq!(offer.unwrap().financier.as_ref(), Some(a(by)));
                }
            }
            Op::Pay { n, by, amount } => {
                let k = find(n);
                let owner = w.reg.owner_of(&k);
                let before = (w.balance(a(by)), owner.as_ref().map(|o| w.balance(o)));
                if let Ok(Ok(taken)) = w.reg.try_pay(a(by), &k, &amount, &w.usdc) {
                    assert!(taken > 0 && taken <= amount, "I2: took too much");
                    let owner = owner.unwrap();
                    if owner != *a(by) {
                        assert_eq!(w.balance(a(by)), before.0 - taken);
                        assert_eq!(w.balance(&owner), before.1.unwrap() + taken);
                    }
                }
            }
            Op::Transfer { n, by, to } => {
                let k = find(n);
                let owner = w.reg.owner_of(&k);
                if w.reg.try_transfer_pledge(a(by), &k, a(to)).is_ok() {
                    assert_eq!(owner.as_ref(), Some(a(by)), "I1: moved by a stranger");
                }
            }
            Op::Release { n, by } => {
                let _ = w.reg.try_release(a(by), &find(n));
            }
            Op::Cancel { n, by } => {
                let _ = w.reg.try_cancel(a(by), &find(n));
            }
            Op::Dispute { n, by } => {
                let _ = w.reg.try_dispute(a(by), &find(n), &symbol_short!("X"));
            }
            Op::Resolve { n, upheld } => {
                let _ = w.reg.try_resolve(&find(n), &upheld);
            }
            Op::Lapse { n } => {
                let k = find(n);
                w.env.ledger().set_timestamp(NOW + 30 * DAY);
                let before = w.reg.record(&k).map(|r| r.status);
                if w.reg.try_lapse(&k).is_ok() {
                    assert_eq!(before, Some(Status::Disputed));
                }
                // Back again, so that offers do not expire.
                w.env.ledger().set_timestamp(NOW);
            }
        }
    }

    pub fn check(&mut self, op: &Op) {
        let w = &self.w;
        let mut exposure = [0, 0];
        for (i, key) in self.keys.iter().enumerate() {
            let Some(key) = key else { continue };
            let r = w.reg.record(key).unwrap();
            assert!(r.paid >= 0 && r.paid <= r.owed, "I2: {r:?}");
            assert!(r.advance <= r.owed);
            assert_eq!(r.status == Status::Registered, w.reg.is_free(key));
            assert!(!(r.status == Status::Paid && r.paid != r.owed));
            let closed = matches!(
                r.status,
                Status::Paid | Status::Released | Status::Cancelled
            );
            if r.owner.is_some() && !closed {
                exposure[(r.currency == symbol_short!("BRL")) as usize] += r.face;
            }
            if let Some(old) = &self.last[i] {
                let was_closed = matches!(
                    old.status,
                    Status::Paid | Status::Released | Status::Cancelled
                );
                if was_closed {
                    assert_eq!(old, &r, "I7: a closed invoice changed");
                }
                if old.owner.is_some() && old.owner != r.owner {
                    assert!(
                        matches!(op, Op::Transfer { .. }),
                        "I1: owner changed by {op:?}"
                    );
                }
                assert_eq!(
                    (old.face, &old.seller, old.level),
                    (r.face, &r.seller, r.level)
                );
            }
            self.last[i] = Some(r);
        }
        let open = |currency| w.reg.exposure(&w.seller, &currency);
        assert_eq!(
            [open(symbol_short!("USD")), open(symbol_short!("BRL"))],
            exposure,
            "I8"
        );
        assert_eq!(Self::total(w, &self.who), self.supply, "I9");
        assert_eq!(TokenClient::new(&w.env, &w.usdc).balance(&w.id), 0, "I6");
    }
}
