// The two contract accounts on a real network.
// 1. A buyer whose account is signed with a post-quantum ML-DSA-44 key confirms
//    an invoice in the register. The same call signed by another key is refused.
// 2. A program's account pays within its daily limit, is refused over it and is
//    refused an `approve`. The owner key changes the policy. Then the program
//    buys one paid check over x402 from the account.
// Usage: node eval/accounts_check.ts [local|testnet]
import { createRequire } from 'node:module';
import {
  Address,
  Keypair,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { basicNodeSigner } from '@stellar/stellar-sdk/contract';
import { explorerLink, sha256, toHex, utf8 } from '@pledge/sdk';
import { address, bytes, i128 } from '../scripts/lib/contract.ts';
import { Net, call, networkArg, networks, root, wasm, writeResult } from '../scripts/lib/net.ts';
import { codeOf } from '../scripts/lib/refusals.ts';
import { Session, USDC, usdc } from '../scripts/lib/session.ts';
import { keygen, sign as pqSign } from '../scripts/pq-sign.ts';

const API = process.env.API_URL ?? 'https://pledge.prashantthakur.dev';
const s = new Session(networkArg());
const { net, d } = s;
const token = d.tokens.USDC;

interface Step {
  step: string;
  outcome: string;
  hash?: string;
  link?: string;
  ledger?: number;
  /** As declared by the transaction, from its simulation. */
  instructions?: number;
  fee_stroops?: number;
  detail?: string;
  error?: string;
}
const steps: Step[] = [];
function log(step: Step) {
  if (step.hash && net.name === 'testnet') step.link = explorerLink('tx', step.hash);
  steps.push(step);
  console.log(`${step.outcome.padEnd(28)} ${step.step}  ${step.hash ?? step.error ?? ''}`);
}

const symbol = (name: string) => xdr.ScVal.scvSymbol(name);
const entry = (key: xdr.ScVal, val: xdr.ScVal) => new xdr.ScMapEntry({ key, val });
const latest = async () => (await net.server.getLatestLedger()).sequence;

type Done = Awaited<ReturnType<Net['submit']>>;
function facts(done: Done): Pick<Step, 'hash' | 'ledger' | 'instructions' | 'fee_stroops'> {
  const env = done.envelopeXdr;
  const ext = env.type === 'envelopeTypeTx' ? env.v1.tx.ext : undefined;
  return {
    hash: done.hash,
    ledger: done.ledger,
    fee_stroops: Number(done.resultXdr.feeCharged),
    instructions: ext && 'sorobanData' in ext ? ext.sorobanData.resources.instructions : undefined,
  };
}

// --- Authorisations by a contract account ---

type Signature = (
  payload: Uint8Array,
) => Promise<Uint8Array | { signature: Uint8Array; publicKey: string } | { signatureScVal: xdr.ScVal }>;
const host = (op: xdr.Operation) => {
  const f = op.body.type === 'invokeHostFunction' ? op.body.invokeHostFunctionOp.hostFunction : undefined;
  if (f?.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a contract call');
  return f;
};

/**
 * The call `op`, approved by contract account `account` with `signature`. The
 * account's approval is the root of its tree, as it is for every call here.
 */
async function approved(op: xdr.Operation, account: string, signature: Signature, nonce?: bigint, until?: number) {
  const func = host(op);
  const unsigned = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(account).toScAddress(),
        nonce: nonce ?? BigInt(`0x${toHex(crypto.getRandomValues(new Uint8Array(8)))}`) & 0x7fff_ffff_ffff_ffffn,
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(func.invokeContract),
      subInvocations: [],
    }),
  });
  const signed = await authorizeEntry(
    unsigned,
    (_, payload) => signature(payload),
    until ?? (await latest()) + 100,
    net.passphrase,
  );
  const credentials = signed.credentials;
  if (credentials.type !== 'sorobanCredentialsAddress') throw new Error('unexpected credentials');
  return {
    op: Operation.invokeHostFunction({ func, auth: [signed] }),
    nonce: credentials.address.nonce,
    until: credentials.address.signatureExpirationLedger,
  };
}

const errorText = (e: unknown) =>
  String((e as Error).message ?? e)
    .replace(/\s+/g, ' ')
    .slice(0, 300);

/** Why an account does not approve: with an error of its own, or because the signature is not the key's. */
type Reason = number | 'signature';

/** What a simulation says when it refuses a call. Silence, or a call that would go through, is no refusal and is thrown. */
async function simulatedRefusal(name: string, source: Keypair, refused: xdr.Operation): Promise<string> {
  const said = await net.simulate(source.publicKey(), refused).then(
    () => undefined,
    (e: Error) => e.message,
  );
  if (said === undefined) throw new Error(`${name}: the simulation accepted it`);
  if (!/Error\((Auth|Contract|Crypto),/.test(said)) throw new Error(`${name}: refused for another reason: ${said}`);
  return said;
}

/**
 * Shows that `refused` is refused for this reason. Simulation runs the account's check and stops
 * there. To put the refusal on the ledger too, it is sent with the resources of
 * `similar`, a call with the same footprint that succeeds.
 */
async function refuse(name: string, source: Keypair, refused: xdr.Operation, similar: xdr.Operation, why: Reason) {
  const said = await simulatedRefusal(name, source, refused);
  // The simulation log may not carry the account's own error code. If it names one, that must be the right one.
  const own = said.match(/Error\(Contract, #(\d+)\)/)?.[1];
  if (own && Number(own) !== why) throw new Error(`${name}: refused with error ${own}, not ${why}`);
  const simulation = `simulation: ${errorText(said.split('\n')[0])}${own ? `; Error(Contract, #${own})` : ''}`;

  const sim = await net.simulate(source.publicKey(), similar);
  const tx = new TransactionBuilder(await net.server.getAccount(source.publicKey()), {
    fee: String(Number(sim.minResourceFee) + 100_000),
    networkPassphrase: net.passphrase,
  })
    .addOperation(refused)
    .setSorobanData(sim.transactionData.build())
    .setTimeout(120)
    .build();
  tx.sign(source);
  const sent = await net.server.sendTransaction(tx).catch(errorText);
  if (typeof sent === 'string' || sent.status !== 'PENDING') {
    // It never reached a ledger, so the simulation is all there is to show, and it must say why.
    const kept = typeof sent === 'string' ? sent : sent.status;
    if (!own && !(why === 'signature' && /Error\(Crypto,/.test(said)))
      throw new Error(`${name}: the simulation does not say why, and the network did not take the call: ${kept}`);
    log({ step: name, outcome: 'REFUSED in simulation', error: `${simulation}; not on the ledger: ${kept}` });
    return;
  }

  // From here on the ledger decides. A call that went through, or failed for another reason, is a finding and not a refusal.
  const done = await net.server.pollTransaction(sent.hash, { attempts: 60 });
  if (done.status !== 'FAILED') throw new Error(`${name}: expected a refusal, got ${done.status}: ${sent.hash}`);
  const events = (done.diagnosticEventsXdr ?? []).map((e) => JSON.stringify(e.toJson())).join(' ');
  const errors = [...new Set(events.match(/"error":\{"[a-z]+":[^}]*\}/g) ?? [])].join(', ') || 'none';
  const right = why === 'signature' ? errors.includes('"crypto":') : codeOf(done)?.code === why;
  if (!right) throw new Error(`${name}: expected ${why}, but the ledger's events name ${errors}: ${sent.hash}`);
  log({
    step: name,
    outcome: 'REFUSED on the ledger',
    hash: sent.hash,
    ledger: done.ledger,
    fee_stroops: Number(done.resultXdr.feeCharged),
    error: `${simulation}; ledger events: ${errors}`,
  });
}

async function deploy(signer: Keypair, name: string, args: xdr.ScVal[]) {
  const wasmHash = await net.upload(signer, wasm(name));
  const done = await net.submit(
    signer,
    Operation.createCustomContract({
      address: Address.fromString(signer.publicKey()),
      wasmHash,
      constructorArgs: args,
    }),
  );
  const id = Address.fromScVal(done.returnValue!).toString();
  log({ step: `Deploy ${name}: ${id}`, outcome: 'DEPLOYED', ...facts(done) });
  return id;
}

const view = async (contract: string, fn: string, ...args: xdr.ScVal[]) =>
  scValToNative((await net.simulate(submitter.publicKey(), call(contract, fn, ...args))).result!.retval);

const { protocolVersion } = await net.server.getLatestLedger();
const version = await net.server.getVersionInfo();
const submitter = await net.fundedKey();

// --- 1. A post-quantum buyer ---

const pqKey = keygen();
const otherKey = keygen();
const pqSignature =
  (seed: Uint8Array): Signature =>
  async (payload) => ({ signatureScVal: bytes(pqSign(seed, payload)) });
const pq = await deploy(submitter, 'pq_account', [bytes(pqKey.publicKey)]);

// The seller desk's "Ask the buyer" request names the buyer and the claim. The
// desk posts it to the site's request list, which is not needed here: the
// buyer signs the same claim directly.
const seller = Keypair.random().publicKey();
const request = (number: string) => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return {
    buyer: pq,
    seller,
    invoice_ref: sha256(salt, utf8(number)),
    face: 150n,
    currency: 'USD',
    due: BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400),
  };
};
const reg = s.as(submitter);
const ack = (r: ReturnType<typeof request>) =>
  call(
    d.registry,
    'ack',
    ...reg.spec.funcArgsToScVals('ack', {
      buyer: r.buyer,
      claim: { seller: r.seller, invoice_ref: r.invoice_ref, face: r.face, currency: r.currency, due: r.due },
    }),
  );

const first = request(`PQ-${Date.now()}`);
const confirmed = await net.submit(submitter, (await approved(ack(first), pq, pqSignature(pqKey.seed))).op);
const invoiceKey = toHex(scValToNative(confirmed.returnValue!) as Uint8Array);
log({
  step: `The post-quantum buyer confirms a 1.50 USD invoice (key ${invoiceKey})`,
  outcome: 'ACKNOWLEDGED',
  ...facts(confirmed),
});
const record = (await view(d.registry, 'record', bytes(Buffer.from(invoiceKey, 'hex')))) as
  { level: number; seller: string } | undefined;
if (record?.seller !== seller) throw new Error('the register has no record of the confirmed invoice');

const second = request(`PQ-${Date.now()}-2`);
const good = await approved(ack(second), pq, pqSignature(pqKey.seed));
const forged = await approved(ack(second), pq, pqSignature(otherKey.seed), good.nonce, good.until);
await refuse(
  'The same kind of confirmation, signed by another ML-DSA-44 key',
  submitter,
  forged.op,
  good.op,
  'signature',
);

// --- 2. A program's account with a daily limit ---

const owner = await net.fundedKey();
const agent = await net.fundedKey();
const payee = await s.fund(Keypair.random());
const funder = await s.fund(Keypair.random(), 3n * USDC);
const LIMIT = 2n * USDC;
const policy = (limit: bigint, payees: string[]) =>
  xdr.ScVal.scvMap([
    entry(symbol('limits'), xdr.ScVal.scvMap([entry(address(token), i128(limit))])),
    entry(symbol('payees'), xdr.ScVal.scvVec(payees.map(address))),
  ]);
const ed25519 =
  (k: Keypair): Signature =>
  async (payload) => ({ signature: k.sign(Buffer.from(payload)), publicKey: k.publicKey() });

const account = await deploy(owner, 'agent_account', [
  bytes(owner.rawPublicKey()),
  bytes(agent.rawPublicKey()),
  policy(LIMIT, [payee.publicKey()]),
]);
const funded = await net.submit(
  funder,
  call(token, 'transfer', address(funder.publicKey()), address(account), i128(3n * USDC)),
);
log({ step: 'Put 3.00 USDC in the account', outcome: 'FUNDED', ...facts(funded) });

const pay = (amount: bigint, to = payee.publicKey()) =>
  call(token, 'transfer', address(account), address(to), i128(amount));
const paid = await net.submit(agent, (await approved(pay(USDC), account, ed25519(agent))).op);
log({ step: 'The agent key pays the payee 1.00 USDC', outcome: 'PAID', ...facts(paid) });
const remaining = BigInt((await view(account, 'remaining', address(token))) as bigint);
if (remaining !== LIMIT - USDC) throw new Error(`remaining is ${remaining}`);

const within = await approved(pay(USDC / 2n), account, ed25519(agent));
const over = await approved(pay((3n * USDC) / 2n), account, ed25519(agent), within.nonce, within.until);
await refuse(`The agent key pays 1.50 USDC with ${usdc(remaining)} USDC left today`, agent, over.op, within.op, 7);

const approve = call(
  token,
  'approve',
  address(account),
  address(payee.publicKey()),
  i128(USDC),
  nativeToScVal((await latest()) + 1000, { type: 'u32' }),
);
const byOwner = await approved(approve, account, ed25519(owner));
const byAgent = await approved(approve, account, ed25519(agent), byOwner.nonce, byOwner.until);
await refuse('The agent key approves a spender', agent, byAgent.op, byOwner.op, 4);

// The paid check's receiver joins the payees, so the program can buy checks.
const required = await fetch(`${API}/v1/check/${invoiceKey}`);
const header = required.headers.get('payment-required');
const offer = header
  ? (JSON.parse(Buffer.from(header, 'base64').toString()).accepts?.[0] as {
      payTo: string;
      amount: string;
      asset: string;
    })
  : undefined;
const payees = [payee.publicKey(), ...(offer && offer.asset === token ? [offer.payTo] : [])];
const changed = await net.submit(
  owner,
  (await approved(call(account, 'set_policy', policy(LIMIT, payees)), account, ed25519(owner))).op,
);
log({
  step: `The owner key adds ${payees.length - 1} payee to the policy`,
  outcome: 'POLICY CHANGED',
  ...facts(changed),
});
const agentChange = await approved(call(account, 'set_policy', policy(100n * USDC, payees)), account, ed25519(agent));
const raise = 'The agent key tries to raise its own limit';
log({
  step: raise,
  outcome: 'REFUSED in simulation',
  error: errorText(await simulatedRefusal(raise, agent, agentChange.op)),
});

// --- 3. One paid check over x402, paid by the account ---

/** Who paid and what the payment declared, from a settled x402 transaction. */
function paidBy(envelope: xdr.TransactionEnvelope) {
  const fee_payer =
    envelope.type === 'envelopeTypeTxFeeBump' ? 'the facilitator, in a fee bump' : 'the transaction source';
  const inner =
    envelope.type === 'envelopeTypeTxFeeBump'
      ? envelope.feeBump.tx.innerTx.v1.tx
      : envelope.type === 'envelopeTypeTx'
        ? envelope.v1.tx
        : undefined;
  const op = inner?.operations[0]?.body;
  const f = op?.type === 'invokeHostFunction' ? op.invokeHostFunctionOp.hostFunction : undefined;
  const args =
    f?.type === 'hostFunctionTypeInvokeContract' ? f.invokeContract.args.map((a) => scValToNative(a) as unknown) : [];
  return {
    instructions: inner && 'sorobanData' in inner.ext ? inner.ext.sorobanData.resources.instructions : undefined,
    detail: `transfer from ${String(args[0])} to ${String(args[1])}, ${String(args[2])} units; fee paid by ${fee_payer}`,
  };
}

let x402: object = { attempted: false, reason: 'the API did not ask for a USDC payment' };
if (offer && offer.asset === token && net.name === 'testnet') {
  const need = createRequire(`${root}agents/underwriter/package.json`);
  const { x402Client } = need('@x402/core/client') as {
    x402Client: new () => { register: (n: string, s: unknown) => unknown };
  };
  const { wrapFetchWithPayment, decodePaymentResponseHeader } = need('@x402/fetch') as {
    wrapFetchWithPayment: (f: typeof fetch, c: unknown) => typeof fetch;
    decodePaymentResponseHeader: (h: string) => { success: boolean; transaction: string; payer?: string };
  };
  const { ExactStellarScheme } = need('@x402/stellar/exact/client') as {
    ExactStellarScheme: new (signer: unknown, rpc: { url: string }) => unknown;
  };
  // The account pays, and the agent key signs for it.
  const signer = { address: account, signAuthEntry: basicNodeSigner(agent, net.passphrase).signAuthEntry };
  const client = new x402Client();
  client.register('stellar:testnet', new ExactStellarScheme(signer, { url: networks[net.name].rpcUrl }));
  const before = BigInt((await view(account, 'spent_today', address(token))) as bigint);
  try {
    const r = await wrapFetchWithPayment(fetch, client)(`${API}/v1/check/${invoiceKey}`);
    const receipt = r.headers.get('payment-response');
    const settled = receipt ? decodePaymentResponseHeader(receipt) : undefined;
    const body = (await r.json()) as object;
    const after = BigInt((await view(account, 'spent_today', address(token))) as bigint);
    x402 = {
      attempted: true,
      status: r.status,
      price_usdc: Number(offer.amount) / 1e7,
      pay_to: offer.payTo,
      settled,
      answer: body,
      spent_today_before: Number(before),
      spent_today_after: Number(after),
    };
    if (r.status === 200 && settled?.transaction) {
      const tx = await net.server.getTransaction(settled.transaction);
      log({
        step: `The account buys one paid check over x402 for ${Number(offer.amount) / 1e7} USDC`,
        outcome: 'PAID OVER x402',
        hash: settled.transaction,
        ...(tx.status === 'SUCCESS' && {
          ledger: tx.ledger,
          fee_stroops: Number(tx.resultXdr.feeCharged),
          ...paidBy(tx.envelopeXdr),
        }),
      });
    } else {
      log({
        step: 'The account tries to buy one paid check over x402',
        outcome: `HTTP ${r.status}`,
        error: JSON.stringify(body).slice(0, 300),
      });
    }
  } catch (e) {
    x402 = { attempted: true, error: errorText(e) };
    log({ step: 'The account tries to buy one paid check over x402', outcome: 'FAILED', error: errorText(e) });
  }
}

writeResult(net.name === 'testnet' ? 'accounts_testnet' : 'accounts_local', {
  network: net.name,
  protocol_version: protocolVersion,
  rpc_version: version.version,
  registry: d.registry,
  contracts: { pq_account: pq, agent_account: account },
  agent_account_policy: { token, daily_limit_usdc: Number(LIMIT) / 1e7, day: 'UTC calendar day', payees },
  invoice_key: invoiceKey,
  steps,
  x402,
  caveats: [
    'The seller desk posts its "Ask the buyer" request to the site\'s request list. This check builds the same request but does not post it; the buyer signs the claim directly.',
    'Instructions are those each transaction declared, taken from its simulation, not a meter reading.',
    'A refusal sent to the ledger reuses the resources of a similar call that succeeds, because simulation stops at the refusal.',
    'The ML-DSA-44 and ed25519 keys were made for this run and not kept.',
  ],
});
console.log(`${steps.length} steps written`);
