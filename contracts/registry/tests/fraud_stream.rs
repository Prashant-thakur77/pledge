//! Sends a stream of financing requests through the compiled contract and
//! writes down what it decided. `eval/fraud/run.sh` builds the stream and the
//! report. Each request is judged by whether a financier's money would move.
mod common;
use common::*;
use pledge_registry::*;
use rsa::RsaPrivateKey;
use sha2::{Digest, Sha256};
use soroban_sdk::{
    symbol_short, testutils::Address as _, token::StellarAssetClient, Address, BytesN,
};
use std::{
    collections::{BTreeMap, HashMap},
    fmt::Write as _,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex, OnceLock,
    },
};

const LENDERS: usize = 10;
const SHARD: usize = 300;
const RICH: i128 = 1_000_000_000_000_000_000;

#[derive(Clone)]
struct Request {
    id: usize,
    kind: String,
    base: usize,
    date: String,
    seller: String,
    buyer: String,
    key: String,
    cents: i128,
    stated: i128,
    lender: usize,
}

fn read(path: &str) -> Vec<Request> {
    let text = std::fs::read_to_string(path).expect("run eval/fraud/inject.py first");
    text.lines()
        .skip(1)
        .map(|line| {
            let f: Vec<&str> = line.split(',').collect();
            Request {
                id: f[0].parse().unwrap(),
                kind: f[1].into(),
                base: f[2].parse().unwrap(),
                date: f[3].into(),
                seller: f[4].into(),
                buyer: f[5].into(),
                key: f[6].into(),
                cents: f[7].parse().unwrap(),
                stated: f[8].parse().unwrap(),
                lender: f[9].parse().unwrap(),
            }
        })
        .collect()
}

/// A key that no register trusts.
fn own_key() -> &'static RsaPrivateKey {
    static KEY: OnceLock<RsaPrivateKey> = OnceLock::new();
    KEY.get_or_init(|| RsaPrivateKey::new(&mut rand::thread_rng(), 2048).unwrap())
}

/// The same sale as a signed e-invoice. Dates move to a month in which the
/// TEST key is valid. The contract does not use them here.
fn payload(r: &Request, cents: i128, number: &str) -> String {
    let irn = hex(&sha256(format!("{}{number}", r.seller).as_bytes()));
    let day = &r.date[8..];
    let data = format!(
        r#"{{"SellerGstin":"0{}","BuyerGstin":"0{}","DocNo":"{number}","DocTyp":"INV","DocDt":"{day}/10/2026","TotInvVal":{}.{:02},"ItemCnt":1,"MainHsnCode":"9983","Irn":"{irn}","IrnDt":"2026-10-{day} 10:00:00"}}"#,
        r.seller,
        r.buyer,
        cents / 100,
        cents % 100
    );
    format!(r#"{{"iss":"TEST","data":"{}"}}"#, data.replace('"', "\\\""))
}

struct Desk {
    w: World,
    lenders: Vec<Address>,
    sellers: HashMap<String, Address>,
    sold: HashMap<usize, BytesN<32>>,
    signed: bool,
}

impl Desk {
    fn new(wasm: &[u8], requests: &[Request], signed: bool) -> Self {
        let w = World::with_wasm(wasm);
        w.env.cost_estimate().budget().reset_unlimited();
        let lenders: Vec<_> = (0..LENDERS).map(|_| Address::generate(&w.env)).collect();
        for who in lenders.iter().chain([&w.buyer]) {
            StellarAssetClient::new(&w.env, &w.usdc).mint(who, &RICH);
        }
        let mut sellers = HashMap::new();
        for r in requests {
            sellers.entry(r.seller.clone()).or_insert_with(|| {
                let account = Address::generate(&w.env);
                w.reg
                    .bind(&account, &Jurisdiction::Brazil, &w.hash_id(&r.seller));
                let gstin = format!("0{}", r.seller);
                w.reg
                    .bind(&account, &Jurisdiction::India, &w.hash_id(&gstin));
                account
            });
        }
        Desk {
            w,
            lenders,
            sellers,
            sold: HashMap::new(),
            signed,
        }
    }

    fn qr(&self, token: &str) -> Evidence {
        Evidence::IndiaQr(self.w.bytes(token))
    }

    /// What the seller shows. `stated` is the amount the seller claims.
    fn evidence(&self, r: &Request) -> Evidence {
        if !self.signed {
            let buyer = BytesN::from_array(&self.w.env, &sha256(r.buyer.as_bytes()));
            return Evidence::BrazilNfe(NfeClaim {
                chave: self.w.bytes(&r.key),
                buyer_ref: buyer,
                face: r.stated,
            });
        }
        let number = &r.key[22..34];
        let shown = payload(r, r.stated, number);
        let token = match r.kind.as_str() {
            // The seller has no signature for these, so reuses one or makes one.
            "renumbered" => with_signature_of(&shown, &payload(r, r.cents, "1")),
            "raised_before_sale" | "raised_and_resold" => {
                with_signature_of(&shown, &payload(r, r.cents, number))
            }
            "invented" | "invented_valid_key" => jws_by(own_key(), &header(), &shown),
            _ => jws(&header(), &shown),
        };
        self.qr(&token)
    }

    /// Registers, offers and finances. Says which error stopped it, if any.
    fn finance(
        &self,
        r: &Request,
        key: Result<BytesN<32>, Error>,
        share: (i128, i128),
    ) -> Result<BytesN<32>, Error> {
        let (w, seller) = (&self.w, &self.sellers[&r.seller]);
        let key = key?;
        flat(w.reg.try_ask(seller, &key, &w.terms(1)))?;
        let quote = flat(w.reg.try_quote_max_advance(&key, &w.usdc))?;
        // A very small invoice can be worth less than one unit of USDC.
        let advance = (quote * share.0 / share.1).max(1);
        let lender = &self.lenders[r.lender];
        flat(
            w.reg
                .try_pledge(lender, &key, &advance, &w.usdc, &Level::Unverified),
        )?;
        Ok(key)
    }

    fn decide(&mut self, r: &Request) -> Result<(), Error> {
        let w = &self.w;
        let seller = self.sellers[&r.seller].clone();
        let register = |e: &Evidence| flat(w.reg.try_register(&seller, e, &(NOW + 60 * DAY)));
        match r.kind.as_str() {
            // The document is genuine and already used. The seller tries to
            // register it again, then to sell the record that exists.
            "sold_twice" | "sold_after_part_payment" | "raised_and_resold" => {
                let known = self.sold[&r.base].clone();
                if r.kind == "sold_after_part_payment" {
                    let half = (w.reg.record(&known).unwrap().owed / 2).max(1);
                    w.reg.pay(&w.buyer, &known, &half, &w.usdc);
                }
                if let Ok(new) = register(&self.evidence(r)) {
                    return self.finance(r, Ok(new), (1, 1)).map(|_| ());
                }
                self.finance(r, Ok(known), (r.stated, r.cents)).map(|_| ())
            }
            // With a signature, the seller can also show the true document and
            // ask for the larger advance.
            "raised_before_sale" if self.signed => {
                if register(&self.evidence(r)).is_ok() {
                    return Ok(());
                }
                let honest = Request {
                    stated: r.cents,
                    kind: "honest".into(),
                    ..r.clone()
                };
                let key = register(&self.evidence(&honest));
                self.finance(r, key, (r.stated, r.cents)).map(|_| ())
            }
            "collusion" if !self.signed => {
                let claim = AckClaim {
                    seller: seller.clone(),
                    invoice_ref: BytesN::from_array(&w.env, &sha256(r.key.as_bytes())),
                    face: r.stated,
                    currency: symbol_short!("BRL"),
                    due: NOW + 60 * DAY,
                };
                let key = flat(w.reg.try_ack(&w.buyer, &claim));
                self.finance(r, key, (1, 1)).map(|_| ())
            }
            _ => {
                let key = register(&self.evidence(r));
                let key = self.finance(r, key, (1, 1))?;
                if r.kind == "honest" {
                    self.sold.insert(r.base, key);
                }
                Ok(())
            }
        }
    }
}

fn sha256(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn header() -> String {
    format!(r#"{{"alg":"RS256","kid":"{TEST_KID}","typ":"JWT"}}"#)
}

/// `shown` with the signature that belongs to `genuine`.
fn with_signature_of(shown: &str, genuine: &str) -> String {
    let (new, old) = (jws(&header(), shown), jws(&header(), genuine));
    let signature = old.rsplit('.').next().unwrap();
    format!("{}.{signature}", new.rsplit_once('.').unwrap().0)
}

trait IntoFlat<T> {
    fn into_flat(self) -> Result<T, Error>;
}
impl<T, C: core::fmt::Debug> IntoFlat<T>
    for Result<Result<T, C>, Result<Error, soroban_sdk::InvokeError>>
{
    fn into_flat(self) -> Result<T, Error> {
        match self {
            Ok(v) => Ok(v.expect("the contract returned another type")),
            Err(e) => Err(e.expect("the contract crashed")),
        }
    }
}
fn flat<T>(r: impl IntoFlat<T>) -> Result<T, Error> {
    r.into_flat()
}

/// Requests about one invoice stay together, in order. The contract decides
/// about each invoice alone, so the ledger can be split between workers.
fn shards(requests: Vec<Request>) -> Vec<Vec<Request>> {
    let mut by_invoice: BTreeMap<usize, Vec<Request>> = BTreeMap::new();
    for r in requests {
        by_invoice.entry(r.base).or_default().push(r);
    }
    let mut out: Vec<Vec<Request>> = vec![vec![]];
    for group in by_invoice.into_values() {
        if out.last().unwrap().len() >= SHARD {
            out.push(vec![]);
        }
        out.last_mut().unwrap().extend(group);
    }
    out
}

#[test]
#[ignore = "needs a stream from eval/fraud/inject.py"]
fn run_the_stream() {
    let name = std::env::var("STREAM").unwrap_or("202401_smoke".into());
    let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../../target");
    let wasm = std::fs::read(format!("{root}/wasm32v1-none/release/pledge_registry.wasm"))
        .expect("run stellar contract build first");
    let workers: usize = std::env::var("WORKERS").map_or(8, |n| n.parse().unwrap());
    let all = shards(read(&format!("{root}/eval/stream_{name}.csv")));
    let jobs: Vec<(bool, &Vec<Request>)> = [false, true]
        .iter()
        .flat_map(|signed| all.iter().map(move |s| (*signed, s)))
        .collect();
    let next = AtomicUsize::new(0);
    let decisions = Mutex::new(vec![]);
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| loop {
                let Some((signed, requests)) = jobs.get(next.fetch_add(1, Ordering::Relaxed))
                else {
                    return;
                };
                let mut desk = Desk::new(&wasm, requests, *signed);
                let done: Vec<_> = requests
                    .iter()
                    .map(|r| (r.id, *signed, desk.decide(r).err()))
                    .collect();
                decisions.lock().unwrap().extend(done);
            });
        }
    });
    let mut decisions = decisions.into_inner().unwrap();
    decisions.sort_by_key(|d| (d.0, d.1));
    let mut text = String::from("id,document,error\n");
    for (id, signed, error) in &decisions {
        let document = if *signed { "signed" } else { "access_key" };
        let error = error.map_or(String::new(), |e| format!("{e:?}"));
        writeln!(text, "{id},{document},{error}").unwrap();
    }
    std::fs::write(format!("{root}/eval/decisions_{name}.csv"), text).unwrap();
}
