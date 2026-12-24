//! The agent key can only pay allowed payees in allowed tokens, up to a daily
//! limit. The owner key can do anything.
use agent_account::{AgentAccount, AgentAccountClient, Error, Policy, Signature, DAY};
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    auth::{Context, ContractContext, ContractExecutable, CreateContractHostFnContext},
    contract, contractimpl, map,
    testutils::{storage::Instance as _, Address as _, Ledger, MuxedAddress as _},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{
        self, HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs, Limits,
        ScSymbol, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, IntoVal, MuxedAddress, Symbol, TryFromVal, Val, Vec,
};
use std::cell::Cell;

const UNIT: i128 = 10_000_000;
const LIMIT: i128 = 100 * UNIT;
/// 2027-01-15 09:20 UTC.
const NOW: u64 = 1_800_000_000;

struct World {
    env: Env,
    account: Address,
    client: AgentAccountClient<'static>,
    owner: SigningKey,
    agent: SigningKey,
    usdc: Address,
    /// A token the policy does not name.
    other_token: Address,
    shop: Address,
    stranger: Address,
    nonce: Cell<i64>,
}

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn public(env: &Env, k: &SigningKey) -> BytesN<32> {
    BytesN::from_array(env, &k.verifying_key().to_bytes())
}

impl World {
    fn new() -> Self {
        Self::build(None)
    }

    /// Runs the compiled account in place of the one built into the test.
    fn with_wasm() -> Self {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../target/wasm32v1-none/release/agent_account.wasm"
        );
        Self::build(Some(
            std::fs::read(path).expect("run `stellar contract build` first"),
        ))
    }

    fn build(wasm: Option<std::vec::Vec<u8>>) -> Self {
        let env = Env::default();
        env.ledger().with_mut(|l| {
            l.timestamp = NOW;
            l.sequence_number = 1000;
        });
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let usdc = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let other_token = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let shop = Address::generate(&env);
        let (owner, agent) = (key(1), key(2));
        let policy = Policy {
            limits: map![&env, (usdc.clone(), LIMIT)],
            payees: vec![&env, shop.clone()],
        };
        let arguments = (public(&env, &owner), public(&env, &agent), policy);
        let account = match wasm {
            Some(code) => env.register(code.as_slice(), arguments),
            None => env.register(AgentAccount, arguments),
        };
        for token in [&usdc, &other_token] {
            StellarAssetClient::new(&env, token).mint(&account, &(1_000 * UNIT));
        }
        // From here on every signature is checked for real.
        env.set_auths(&[]);
        World {
            client: AgentAccountClient::new(&env, &account),
            stranger: Address::generate(&env),
            env,
            account,
            owner,
            agent,
            usdc,
            other_token,
            shop,
            nonce: Cell::new(100),
        }
    }

    fn sign(&self, payload: &[u8; 32], keys: &[&SigningKey]) -> Vec<Signature> {
        let mut out = Vec::new(&self.env);
        for k in keys {
            out.push_back(Signature {
                public_key: public(&self.env, k),
                signature: BytesN::from_array(&self.env, &k.sign(payload).to_bytes()),
            });
        }
        out
    }

    /// Runs `__check_auth` directly with a fresh payload.
    fn check(&self, keys: &[&SigningKey], contexts: &[Context]) -> Result<(), Error> {
        let payload = [9u8; 32];
        let mut all = Vec::new(&self.env);
        for c in contexts {
            all.push_back(c.clone());
        }
        let r = self.env.try_invoke_contract_check_auth::<Error>(
            &self.account,
            &BytesN::from_array(&self.env, &payload),
            self.sign(&payload, keys).into_val(&self.env),
            &all,
        );
        match r {
            Ok(()) => Ok(()),
            Err(Ok(e)) => Err(e),
            Err(Err(e)) => panic!("not a contract error: {e:?}"),
        }
    }

    fn call(&self, contract: &Address, name: &str, args: Vec<Val>) -> Context {
        Context::Contract(ContractContext {
            contract: contract.clone(),
            fn_name: Symbol::new(&self.env, name),
            args,
        })
    }

    fn transfer(&self, token: &Address, to: &Address, amount: i128) -> Context {
        let args = (self.account.clone(), to.clone(), amount).into_val(&self.env);
        self.call(token, "transfer", args)
    }

    /// A signed authorisation for one call, as a wallet would send it.
    fn entry(
        &self,
        contract: &Address,
        name: &str,
        args: Vec<Val>,
        nonce: i64,
        keys: &[&SigningKey],
    ) -> SorobanAuthorizationEntry {
        let args: std::vec::Vec<ScVal> = args
            .iter()
            .map(|v| ScVal::try_from_val(&self.env, &v).unwrap())
            .collect();
        let invocation = SorobanAuthorizedInvocation {
            function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                contract_address: contract.into(),
                function_name: ScSymbol(name.try_into().unwrap()),
                args: args.try_into().unwrap(),
            }),
            sub_invocations: VecM::default(),
        };
        let expiration = self.env.ledger().sequence() + 100;
        let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
            network_id: xdr::Hash(self.env.ledger().network_id().to_array()),
            nonce,
            signature_expiration_ledger: expiration,
            invocation: invocation.clone(),
        });
        let preimage = preimage.to_xdr(Limits::none()).unwrap();
        let payload = self
            .env
            .crypto()
            .sha256(&Bytes::from_slice(&self.env, &preimage))
            .to_array();
        let signature = self.sign(&payload, keys);
        SorobanAuthorizationEntry {
            credentials: SorobanCredentials::Address(SorobanAddressCredentials {
                address: (&self.account).into(),
                nonce,
                signature_expiration_ledger: expiration,
                signature: ScVal::try_from_val(&self.env, &signature.to_val()).unwrap(),
            }),
            root_invocation: invocation,
        }
    }

    /// Pays from the account with a real signature by `keys`.
    fn pay(&self, keys: &[&SigningKey], token: &Address, to: &Address, amount: i128) -> bool {
        let args = (self.account.clone(), to.clone(), amount).into_val(&self.env);
        self.env
            .set_auths(&[self.entry(token, "transfer", args, self.next_nonce(), keys)]);
        TokenClient::new(&self.env, token)
            .try_transfer(&self.account, to, &amount)
            .is_ok()
    }

    fn next_nonce(&self) -> i64 {
        self.nonce.set(self.nonce.get() + 1);
        self.nonce.get()
    }

    fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(who)
    }
}

// --- __check_auth on its own ---

#[test]
fn the_agent_may_pay_an_allowed_payee_within_the_limit() {
    let w = World::new();
    assert_eq!(
        w.check(&[&w.agent], &[w.transfer(&w.usdc, &w.shop, LIMIT)]),
        Ok(())
    );
    assert_eq!(w.client.spent_today(&w.usdc), LIMIT);
    assert_eq!(w.client.remaining(&w.usdc), 0);
}

#[test]
fn the_agent_may_not_go_over_the_limit() {
    let w = World::new();
    let pay = |n| w.check(&[&w.agent], &[w.transfer(&w.usdc, &w.shop, n)]);
    assert_eq!(pay(LIMIT + 1), Err(Error::OverLimit));
    assert_eq!(pay(60 * UNIT), Ok(()));
    assert_eq!(pay(41 * UNIT), Err(Error::OverLimit));
    assert_eq!(pay(40 * UNIT), Ok(()));
    assert_eq!(pay(1), Err(Error::OverLimit));
    assert_eq!(w.client.spent_today(&w.usdc), LIMIT);
}

#[test]
fn two_payments_in_one_approval_count_together() {
    let w = World::new();
    let half = w.transfer(&w.usdc, &w.shop, LIMIT / 2 + 1);
    assert_eq!(
        w.check(&[&w.agent], &[half.clone(), half]),
        Err(Error::OverLimit)
    );
    assert_eq!(w.client.spent_today(&w.usdc), 0);
}

#[test]
fn the_agent_may_not_pay_anyone_else() {
    let w = World::new();
    assert_eq!(
        w.check(&[&w.agent], &[w.transfer(&w.usdc, &w.stranger, UNIT)]),
        Err(Error::UnknownPayee)
    );
}

#[test]
fn the_agent_may_not_pay_in_another_token() {
    let w = World::new();
    assert_eq!(
        w.check(&[&w.agent], &[w.transfer(&w.other_token, &w.shop, UNIT)]),
        Err(Error::UnknownToken)
    );
}

#[test]
fn the_agent_may_only_pay_from_this_account() {
    let w = World::new();
    let args = (w.stranger.clone(), w.shop.clone(), UNIT).into_val(&w.env);
    assert_eq!(
        w.check(&[&w.agent], &[w.call(&w.usdc, "transfer", args)]),
        Err(Error::NotFromAccount)
    );
}

#[test]
fn the_agent_may_not_send_nothing_or_less() {
    let w = World::new();
    for n in [0, -UNIT] {
        assert_eq!(
            w.check(&[&w.agent], &[w.transfer(&w.usdc, &w.shop, n)]),
            Err(Error::BadAmount)
        );
    }
}

#[test]
fn the_agent_may_not_approve_or_call_anything_but_transfer() {
    let w = World::new();
    let e = &w.env;
    let refused = [
        w.call(
            &w.usdc,
            "approve",
            (w.account.clone(), w.shop.clone(), UNIT, 2000u32).into_val(e),
        ),
        w.call(&w.usdc, "set_admin", (w.stranger.clone(),).into_val(e)),
        w.call(&w.usdc, "burn", (w.account.clone(), UNIT).into_val(e)),
        w.call(
            &w.usdc,
            "transfer_from",
            (w.shop.clone(), w.account.clone(), w.shop.clone(), UNIT).into_val(e),
        ),
        w.call(
            &w.account,
            "upgrade",
            (BytesN::from_array(e, &[1; 32]),).into_val(e),
        ),
        w.call(&w.account, "set_agent", (public(e, &w.agent),).into_val(e)),
        w.call(&w.stranger, "transfer", (w.account.clone(),).into_val(e)),
        Context::CreateContractHostFn(CreateContractHostFnContext {
            executable: ContractExecutable::Wasm(BytesN::from_array(e, &[2; 32])),
            salt: BytesN::from_array(e, &[3; 32]),
        }),
    ];
    for c in refused {
        assert_eq!(
            w.check(&[&w.agent], std::slice::from_ref(&c)),
            Err(Error::NotAllowed)
        );
        // Nor hidden behind an allowed payment.
        let ok = w.transfer(&w.usdc, &w.shop, UNIT);
        assert_eq!(w.check(&[&w.agent], &[ok, c]), Err(Error::NotAllowed));
    }
    assert_eq!(w.client.spent_today(&w.usdc), 0);
}

#[test]
fn a_muxed_payee_counts_as_its_base_account() {
    let w = World::new();
    let muxed = MuxedAddress::generate(&w.env);
    let policy = Policy {
        limits: map![&w.env, (w.usdc.clone(), LIMIT)],
        payees: vec![&w.env, muxed.address()],
    };
    w.env.mock_all_auths();
    w.client.set_policy(&policy);
    let to = |m: &MuxedAddress| {
        let args = (w.account.clone(), m.clone(), UNIT).into_val(&w.env);
        w.check(&[&w.agent], &[w.call(&w.usdc, "transfer", args)])
    };
    assert_eq!(to(&MuxedAddress::new(muxed.clone(), 7)), Ok(()));
    let stranger = MuxedAddress::generate(&w.env);
    assert_eq!(to(&stranger), Err(Error::UnknownPayee));
}

#[test]
fn the_owner_may_do_anything() {
    let w = World::new();
    let e = &w.env;
    let anything = [
        w.transfer(&w.other_token, &w.stranger, 10 * LIMIT),
        w.call(
            &w.usdc,
            "approve",
            (w.account.clone(), w.shop.clone(), UNIT, 2000u32).into_val(e),
        ),
    ];
    assert_eq!(w.check(&[&w.owner], &anything), Ok(()));
    assert_eq!(w.check(&[&w.agent, &w.owner], &anything), Ok(()));
    // Owner payments do not use up the agent's allowance.
    assert_eq!(w.client.remaining(&w.usdc), LIMIT);
}

#[test]
fn unknown_or_repeated_or_missing_signers_are_refused() {
    let w = World::new();
    let ok = [w.transfer(&w.usdc, &w.shop, UNIT)];
    assert_eq!(w.check(&[&key(7)], &ok), Err(Error::UnknownSigner));
    assert_eq!(
        w.check(&[&w.agent, &key(7)], &ok),
        Err(Error::UnknownSigner)
    );
    assert_eq!(
        w.check(&[&w.agent, &w.agent], &ok),
        Err(Error::DuplicateSigner)
    );
    assert_eq!(w.check(&[], &ok), Err(Error::NoSignature));
}

#[test]
fn a_forged_signature_is_refused() {
    let w = World::new();
    let payload = [9u8; 32];
    let mut sigs = w.sign(&payload, &[&w.agent]);
    let mut forged = sigs.get(0).unwrap();
    let mut bytes = forged.signature.to_array();
    bytes[0] ^= 1;
    forged.signature = BytesN::from_array(&w.env, &bytes);
    sigs.set(0, forged);
    let r = w.env.try_invoke_contract_check_auth::<Error>(
        &w.account,
        &BytesN::from_array(&w.env, &payload),
        sigs.into_val(&w.env),
        &vec![&w.env, w.transfer(&w.usdc, &w.shop, UNIT)],
    );
    assert!(r.is_err());
    assert_eq!(w.client.spent_today(&w.usdc), 0);
}

#[test]
fn the_limit_starts_again_each_utc_day() {
    let w = World::new();
    let pay = |n| w.check(&[&w.agent], &[w.transfer(&w.usdc, &w.shop, n)]);
    assert_eq!(pay(LIMIT), Ok(()));
    let midnight = (NOW / DAY + 1) * DAY;
    w.env.ledger().set_timestamp(midnight - 1);
    assert_eq!(pay(1), Err(Error::OverLimit));
    w.env.ledger().set_timestamp(midnight);
    assert_eq!(w.client.spent_today(&w.usdc), 0);
    assert_eq!(w.client.remaining(&w.usdc), LIMIT);
    assert_eq!(pay(LIMIT), Ok(()));
    assert_eq!(pay(1), Err(Error::OverLimit));
}

#[test]
fn views_describe_the_policy() {
    let w = World::new();
    let p = w.client.policy();
    assert_eq!(p.limits.get(w.usdc.clone()), Some(LIMIT));
    assert!(p.payees.contains(&w.shop));
    assert_eq!(w.client.remaining(&w.other_token), 0);
    assert_eq!(w.client.spent_today(&w.other_token), 0);
    assert_eq!(w.client.agent(), public(&w.env, &w.agent));
    assert_eq!(w.client.owner(), public(&w.env, &w.owner));
}

// --- Real transactions with real signatures ---

#[test]
fn a_signed_payment_moves_money_and_counts() {
    let w = World::new();
    assert!(w.pay(&[&w.agent], &w.usdc, &w.shop, 30 * UNIT));
    assert_eq!(w.balance(&w.shop), 30 * UNIT);
    assert_eq!(w.balance(&w.account), 970 * UNIT);
    assert_eq!(w.client.remaining(&w.usdc), 70 * UNIT);
    // Refused payments leave everything as it was.
    assert!(!w.pay(&[&w.agent], &w.usdc, &w.shop, 71 * UNIT));
    assert!(!w.pay(&[&w.agent], &w.usdc, &w.stranger, UNIT));
    assert!(!w.pay(&[&w.agent], &w.other_token, &w.shop, UNIT));
    assert_eq!(w.balance(&w.shop), 30 * UNIT);
    assert_eq!(w.client.remaining(&w.usdc), 70 * UNIT);
    // The owner key is not limited.
    assert!(w.pay(&[&w.owner], &w.usdc, &w.stranger, 500 * UNIT));
    assert_eq!(w.balance(&w.stranger), 500 * UNIT);
}

/// Calls `transfer` twice, so one transaction carries two approvals.
#[contract]
struct Batch;

#[contractimpl]
impl Batch {
    pub fn pay_twice(env: Env, token: Address, from: Address, to: Address, a: i128, b: i128) {
        let t = TokenClient::new(&env, &token);
        t.transfer(&from, &to, &a);
        t.transfer(&from, &to, &b);
    }
}

#[test]
fn one_transaction_with_two_payments_over_the_limit_is_refused() {
    let w = World::new();
    let batch = BatchClient::new(&w.env, &w.env.register(Batch, ()));
    let approve = |amount: i128, nonce| {
        let args = (w.account.clone(), w.shop.clone(), amount).into_val(&w.env);
        w.entry(&w.usdc, "transfer", args, nonce, &[&w.agent])
    };
    let (a, b) = (60 * UNIT, 50 * UNIT);
    w.env.set_auths(&[approve(a, 1), approve(b, 2)]);
    assert!(batch
        .try_pay_twice(&w.usdc, &w.account, &w.shop, &a, &b)
        .is_err());
    assert_eq!(w.balance(&w.shop), 0);
    assert_eq!(w.client.spent_today(&w.usdc), 0);

    // The same two payments within the limit go through and both count.
    let b = 40 * UNIT;
    w.env.set_auths(&[approve(a, 3), approve(b, 4)]);
    batch.pay_twice(&w.usdc, &w.account, &w.shop, &a, &b);
    assert_eq!(w.balance(&w.shop), LIMIT);
    assert_eq!(w.client.remaining(&w.usdc), 0);
}

#[test]
fn only_the_owner_may_change_the_policy() {
    let w = World::new();
    let wider = Policy {
        limits: map![&w.env, (w.usdc.clone(), 10 * LIMIT)],
        payees: vec![&w.env, w.shop.clone(), w.stranger.clone()],
    };
    let set = |keys: &[&SigningKey], nonce| {
        let args = (wider.clone(),).into_val(&w.env);
        w.env
            .set_auths(&[w.entry(&w.account, "set_policy", args, nonce, keys)]);
        w.client.try_set_policy(&wider).is_ok()
    };
    assert!(!set(&[&w.agent], 1));
    assert_eq!(w.client.policy().payees.len(), 1);
    assert!(set(&[&w.owner], 2));
    assert_eq!(w.client.policy(), wider);
    assert!(w.pay(&[&w.agent], &w.usdc, &w.stranger, 2 * LIMIT));
}

#[test]
fn only_the_owner_may_replace_the_agent_key() {
    let w = World::new();
    let new = key(3);
    let replace = |keys: &[&SigningKey], nonce| {
        let args = (public(&w.env, &new),).into_val(&w.env);
        w.env
            .set_auths(&[w.entry(&w.account, "set_agent", args, nonce, keys)]);
        w.client.try_set_agent(&public(&w.env, &new)).is_ok()
    };
    assert!(!replace(&[&w.agent], 1));
    assert!(replace(&[&w.owner], 2));
    assert!(!w.pay(&[&w.agent], &w.usdc, &w.shop, UNIT));
    assert!(w.pay(&[&new], &w.usdc, &w.shop, UNIT));
}

#[test]
fn a_bad_policy_is_refused() {
    let w = World::new();
    let negative = Policy {
        limits: map![&w.env, (w.usdc.clone(), -1)],
        payees: vec![&w.env, w.shop.clone()],
    };
    w.env.mock_all_auths();
    assert_eq!(
        w.client.try_set_policy(&negative),
        Err(Ok(Error::BadPolicy))
    );
    let same = public(&w.env, &w.owner);
    assert_eq!(w.client.try_set_agent(&same), Err(Ok(Error::BadPolicy)));
}

#[test]
fn a_limit_of_nothing_is_a_policy_that_stops_the_agent() {
    let w = World::new();
    let stopped = Policy {
        limits: map![&w.env, (w.usdc.clone(), 0)],
        payees: vec![&w.env, w.shop.clone()],
    };
    w.env.mock_all_auths();
    w.client.set_policy(&stopped);
    assert_eq!(w.client.remaining(&w.usdc), 0);
    assert_eq!(
        w.check(&[&w.agent], &[w.transfer(&w.usdc, &w.shop, 1)]),
        Err(Error::OverLimit)
    );
}

/// The ledger drops what nobody pays to keep, and this account holds money.
/// Once 15 days have passed, the next use keeps it for another 30.
#[test]
fn each_use_keeps_the_account_alive() {
    const LEDGERS: u32 = 17_280;
    let w = World::new();
    let left = || {
        w.env
            .as_contract(&w.account, || w.env.storage().instance().get_ttl())
    };
    let pass = |days: u32| {
        w.env
            .ledger()
            .with_mut(|l| l.sequence_number += days * LEDGERS)
    };
    let pay = || w.check(&[&w.agent], &[w.transfer(&w.usdc, &w.shop, 1)]);
    assert_eq!(left(), 30 * LEDGERS);
    pass(14);
    pay().unwrap();
    assert_eq!(left(), 16 * LEDGERS, "more than half the time is left");
    pass(1);
    pay().unwrap();
    assert_eq!(left(), 30 * LEDGERS);
}

/// What a payment costs when the account runs as compiled wasm.
#[test]
#[ignore = "needs the compiled contract"]
fn measure_a_payment() {
    let w = World::with_wasm();
    let args = (w.account.clone(), w.shop.clone(), UNIT).into_val(&w.env);
    w.env
        .set_auths(&[w.entry(&w.usdc, "transfer", args, 1, &[&w.agent])]);
    w.env.cost_estimate().budget().reset_default();
    TokenClient::new(&w.env, &w.usdc).transfer(&w.account, &w.shop, &UNIT);
    let budget = w.env.cost_estimate().budget();
    println!(
        "payment by the agent key, wasm: {} instructions, {} bytes of memory",
        budget.cpu_instruction_cost(),
        budget.memory_bytes_cost()
    );
    assert_eq!(w.client.spent_today(&w.usdc), UNIT);
    // The same checks hold for the compiled code.
    assert!(!w.pay(&[&w.agent], &w.usdc, &w.stranger, UNIT));
    assert!(!w.pay(&[&w.agent], &w.usdc, &w.shop, LIMIT));
}
