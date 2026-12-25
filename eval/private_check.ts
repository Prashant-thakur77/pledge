// Private registration of an Indian e-invoice, end to end. Chromium makes the
// proof from the browser build of packages/prover, and a register deployed for
// this run alone checks it: the invoice is registered without its QR code, the
// QR code itself is then refused, and the invoice is financed and paid.
// The live register is not touched, and every key here is made up and thrown away.
// Needs `stellar contract build` and `pnpm -r build`.
// Usage: node eval/private_check.ts [local|testnet]
import { createHash, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { cpus } from 'node:os';
import { gzipSync } from 'node:zlib';
import { Address, Asset, Keypair, Operation, type rpc, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import {
  type Config,
  type Evidence,
  Jurisdiction,
  Level,
  Status,
  explorerLink,
  fromHex,
  hiddenBuyerRef,
  identifierHash,
  parseIndiaQr,
  toHex,
  utf8,
} from '@pledge/sdk';
import { gates } from '../packages/prover/dist/index.js';
import { TEST_KID, testGstin, testQr } from '../scripts/lib/invoices.ts';
import { Net, call, networkArg, root, send, wasm, writeResult } from '../scripts/lib/net.ts';

/** The parts of Playwright that this file uses. The library belongs to apps/web. */
interface Page {
  on(
    event: 'requestfinished',
    then: (r: { url(): string; sizes(): Promise<{ responseBodySize: number }> }) => void,
  ): void;
  goto(url: string): Promise<unknown>;
  evaluate<A, R>(run: (a: A) => Promise<R>, a: A): Promise<R>;
}
interface Browser {
  version(): string;
  newContext(): Promise<{ newPage(): Promise<Page>; close(): Promise<void> }>;
  newBrowserCDPSession(): Promise<{
    send(method: 'SystemInfo.getProcessInfo'): Promise<{ processInfo: { type: string; id: number }[] }>;
  }>;
  close(): Promise<void>;
}
const { chromium } = createRequire(`${root}apps/web/package.json`)('@playwright/test') as {
  chromium: { launch(): Promise<Browser> };
};

const net = new Net(networkArg('testnet'));
const USDC = 10_000_000n;
const THREADS = 4;

// --- Two synthetic invoices, signed with a TEST key made for this run ---

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const modulus = new Uint8Array(
  Buffer.from(
    createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })).export({ format: 'jwk' }).n!,
    'base64url',
  ),
);
const [sellerGstin, buyerGstin] = [testGstin(), testGstin()];
const issued = new Date(Date.now() - 3 * 86_400_000);
const qr = (number: string, total: number) => testQr({ sellerGstin, buyerGstin, number, total, issued }, pem);
const [hidden, shown] = [qr('PRIV/2026/001', 84_750.5), qr('OPEN/2026/002', 52_300)];
const idSalt = new Uint8Array(randomBytes(32));

// --- The proofs, made in Chromium ---

type Proof = Extract<Evidence, { tag: 'IndiaProof' }>['values'][0];
interface Run {
  load_ms: number;
  solve_ms: number;
  prove_ms: number;
  total_ms: number;
}

const files = `${root}packages/prover/dist/browser/`;
const types: Record<string, string> = { js: 'text/javascript', wasm: 'application/wasm' };
const packed = new Map(readdirSync(files).map((f) => [`/${f}`, gzipSync(readFileSync(files + f))]));
/** Serves the prover compressed, as the site's host does. Counts what it sent. */
async function serve<T>(isolated: boolean, run: (url: string, sent: Map<string, number>) => Promise<T>): Promise<T> {
  const sent = new Map<string, number>();
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://localhost').pathname;
    if (isolated) {
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    }
    const body = packed.get(path);
    if (path === '/')
      return void res.setHeader('Content-Type', 'text/html').end('<!doctype html><title>Prover</title>');
    if (!body) return void res.writeHead(404).end();
    sent.set(path, body.length);
    res
      .writeHead(200, {
        'Content-Type': types[path.split('.').pop()!]!,
        'Content-Encoding': 'gzip',
        'Cache-Control': 'max-age=3600',
      })
      .end(body);
  });
  await new Promise<void>((done) => server.listen(0, 'localhost', done));
  try {
    return await run(`http://localhost:${(server.address() as AddressInfo).port}/`, sent);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

/** Highest memory that a process has used so far. */
const peakMegabytes = (pid: number) =>
  Math.round(Number(/VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]) / 1024);

async function inPage(browser: Browser, threads: number, tokens: string[]) {
  return serve(threads > 1, async (url, sent) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const elsewhere: Promise<[string, number]>[] = [];
    page.on('requestfinished', (r) => {
      const { hostname, pathname } = new URL(r.url());
      if (hostname !== 'localhost' && r.url().startsWith('http')) {
        elsewhere.push(r.sizes().then((s) => [`${hostname}${pathname}`, s.responseBodySize]));
      }
    });
    await page.goto(url);
    const made: { blind: Uint8Array; proof: Proof; run: Run }[] = [];
    for (const token of tokens) {
      const blind = toHex(new Uint8Array(randomBytes(32)));
      const out = await page.evaluate(
        async (a) => {
          const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (x) => parseInt(x, 16));
          const from = performance.now();
          const at: Record<string, number> = {};
          const { proveIndiaQr } = await import(/* the folder that is served */ `${location.origin}/index.js`);
          const evidence = await proveIndiaQr(a.token, {
            modulus: bytes(a.modulus),
            idSalt: bytes(a.idSalt),
            blind: bytes(a.blind),
            threads: a.threads,
            onStep: (step: string) => (at[step] = performance.now()),
          });
          const end = performance.now();
          const claim = Object.entries(evidence.values[0] as Record<string, Uint8Array>).map(([k, v]) => [
            k,
            Array.from(v, (b) => b.toString(16).padStart(2, '0')).join(''),
          ]);
          return {
            claim,
            isolated: crossOriginIsolated,
            run: {
              load_ms: at.solve! - from,
              solve_ms: at.prove! - at.solve!,
              prove_ms: end - at.prove!,
              total_ms: end - from,
            },
          };
        },
        { token, modulus: toHex(modulus), idSalt: toHex(idSalt), blind, threads },
      );
      if (out.isolated !== threads > 1) throw new Error('the page has the wrong isolation');
      const run = Object.fromEntries(Object.entries(out.run).map(([k, v]) => [k, Math.round(v)])) as unknown as Run;
      console.log(`${threads} thread(s):`, JSON.stringify(run));
      made.push({
        blind: fromHex(blind),
        proof: Object.fromEntries(out.claim.map(([k, v]) => [k, fromHex(v!)])) as unknown as Proof,
        run,
      });
    }
    const session = await browser.newBrowserCDPSession();
    const { processInfo } = await session.send('SystemInfo.getProcessInfo');
    const peak = Math.max(...processInfo.filter((p) => p.type === 'renderer').map((p) => peakMegabytes(p.id)));
    const setup = await Promise.all(elsewhere);
    await context.close();
    const total = (sizes: Iterable<number>) => [...sizes].reduce((a, b) => a + b, 0);
    return {
      made,
      measured: {
        threads,
        first: made[0]!.run,
        ...(made[1] && { second: made[1].run }),
        renderer_peak_mb: peak,
        download_bytes: {
          prover: total(sent.values()),
          public_setup: total(setup.map(([, n]) => n)),
          setup_files: Object.fromEntries(setup),
        },
      },
    };
  });
}

async function withBrowser<T>(run: (browser: Browser) => Promise<T>): Promise<T> {
  const browser = await chromium.launch();
  try {
    return await run(browser);
  } finally {
    await browser.close();
  }
}
let version = '';
const single = await withBrowser((b) => ((version = b.version()), inPage(b, 1, [hidden, shown])));
const several = await withBrowser((b) => inPage(b, THREADS, [hidden]));
const [proof, second] = single.made.map((m) => m.proof) as [Proof, Proof];
const evidence = (p: Proof): Evidence => ({ tag: 'IndiaProof', values: [p] });
const open = (token: string): Evidence => ({ tag: 'IndiaQr', values: [utf8(token)] });

// --- A register for this run ---

const steps: { step: string; outcome: string; hash?: string; link?: string }[] = [];
function log(step: string, outcome: string, hash?: string) {
  steps.push({
    step,
    outcome,
    ...(hash && { hash }),
    ...(hash && net.name === 'testnet' && { link: explorerLink('tx', hash) }),
  });
  console.log(`${outcome.padEnd(28)} ${step}  ${hash ?? ''}`);
}

const [deployer, binder, steward, arbiter, issuer, seller, buyer, factor, other] = (await Promise.all(
  Array.from({ length: 9 }, () => net.fundedKey()),
)) as [Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair];
const asset = new Asset('TESTUSD', issuer.publicKey());
const token = await net.assetContract(deployer, asset);
for (const k of [seller, buyer, factor, other]) {
  await net.submit(
    [k, issuer],
    Operation.changeTrust({ asset }),
    Operation.payment({ asset, destination: k.publicKey(), amount: '10000', source: issuer.publicKey() }),
  );
}
const oracle = await net.deploy(deployer, wasm('mock_oracle'), [Address.fromString(deployer.publicKey()).toScVal()]);
await net.submit(
  deployer,
  call(
    oracle,
    'set_fixed',
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('INR')]),
    nativeToScVal(1_110_000_000_000n, { type: 'i128' }),
  ),
);

const code = wasm('pledge_registry');
const config: Config = {
  steward: steward.publicKey(),
  binder: binder.publicKey(),
  arbiter: arbiter.publicKey(),
  mock_binder: true,
  id_salt: idSalt,
  feeds: new Map([['INR', { oracle, decimals: 14, second: null, mock: true }]]),
  tokens: new Map([[token, { currency: 'USD', decimals: 7 }]]),
  advance_bps: 8000,
  max_price_age: 1800n,
  max_deviation_bps: 500,
  price_rounds: 3,
  timelock: 172_800n,
};
const day = 86_400n,
  now = BigInt(Math.floor(Date.now() / 1000));
const { spec } = net.registry(oracle, deployer);
const id = await net.deploy(
  deployer,
  code,
  spec.funcArgsToScVals('__constructor', {
    config,
    keys: [
      {
        kid: utf8(TEST_KID),
        issuer: utf8('TEST'),
        modulus,
        not_before: now - 365n * day,
        not_after: now + 365n * day,
        test: true,
      },
    ],
  }),
);
console.log(`Throwaway register ${id}`);
const as = (k: Keypair) => net.registry(id, k);
const reg = as(seller);
await send(
  reg.bind({ account: seller.publicKey(), jurisdiction: Jurisdiction.India, id: identifierHash(idSalt, sellerGstin) }),
  net.passphrase,
  [binder],
);
log("Link the seller's hashed tax number to its account (MOCK binder)", 'BOUND');

// --- Registered by proof, and by proof only once ---

const due = now + 60n * day;
const register = (e: Evidence) => ({ seller: seller.publicKey(), evidence: e, due });
type Priced = Awaited<ReturnType<typeof send>>;
async function cost(done: Priced) {
  const sent = await net.server.getTransaction(done.hash);
  if (sent.status !== 'SUCCESS') throw new Error(done.hash);
  return {
    instructions: done.instructions,
    fee_xlm: done.fee / 1e7,
    transaction_bytes: sent.envelopeXdr.toXdr().length,
    tx: done.hash,
  };
}
/** Sends a registration that the contract refuses, priced like `similar`. */
async function refused(
  step: string,
  e: Evidence,
  similar: rpc.Api.SimulateTransactionSuccessResponse,
  number: number,
  name: string,
) {
  const { hash } = await net.submitRefused(seller, net.callOp(reg, 'register', register(e)), similar, number);
  log(step, `REFUSED: ${name}`, hash);
}

const raised = { ...proof, total: utf8('984750.5') };
const priced = net.success(await reg.register(register(evidence(proof))));
await refused('Raise the amount shown beside the proof', evidence(raised), priced, 31, 'BadProof');
const registered = await send(reg.register(register(evidence(proof))));
const key = registered.value as Uint8Array;
if (toHex(key) !== toHex(parseIndiaQr(hidden).key)) throw new Error('the proof gave another key');
log('Register the invoice by its proof', 'REGISTERED', registered.hash);
await refused('Register the same invoice again with its QR code', open(hidden), priced, 1, 'AlreadyRegistered');

const pricedSecond = net.success(await reg.register(register(evidence(second))));
const opened = await send(reg.register(register(open(shown))));
log('Register another invoice with its QR code', 'REGISTERED', opened.hash);
await refused('Register that one again by a proof', evidence(second), pricedSecond, 1, 'AlreadyRegistered');

// --- What the transaction gives away ---

const sent = await net.server.getTransaction(registered.hash);
if (sent.status !== 'SUCCESS') throw new Error(registered.hash);
/** What was sent, and everything the ledger recorded about it. */
const envelope = Buffer.concat(
  [sent.envelopeXdr.toXdr(), sent.resultMetaXdr.toXdr(), sent.resultXdr.toXdr()].map((b) => Buffer.from(b)),
);
const invoice = parseIndiaQr(hidden);
const secrets: [string, Uint8Array][] = [
  ["the seller's tax number", utf8(sellerGstin)],
  ["the buyer's tax number", utf8(buyerGstin)],
  ["the buyer's tax number hashed with the public salt", identifierHash(idSalt, buyerGstin)],
  ['the invoice number', utf8(invoice.documentNumber)],
  ['the invoice reference number', utf8(invoice.irn)],
  ['the signed text', utf8(hidden.split('.')[1]!.slice(0, 60))],
  ["the government's signature", new Uint8Array(Buffer.from(hidden.split('.')[2]!, 'base64url'))],
];
const absent = secrets.map(([what, bytes]) => {
  if (envelope.includes(Buffer.from(bytes))) throw new Error(`the transaction shows ${what}`);
  return what;
});
const visible: [string, Uint8Array][] = [
  ["the seller's tax number hashed with the public salt", identifierHash(idSalt, sellerGstin)],
  ['the amount', proof.total],
  ['the time of signing', proof.issued],
  ['the invoice key', key],
  ["the buyer's tax number hashed with the secret", proof.buyer_ref],
  ["the government key's name", proof.kid],
];
const present = visible.map(([what, bytes]) => {
  if (!envelope.includes(Buffer.from(bytes))) throw new Error(`expected the transaction to show ${what}`);
  return what;
});
log(`Look for ${absent.length} private values in the transaction`, 'NONE FOUND');

// --- Financed and paid like any other ---

await send(
  as(seller).ask({
    seller: seller.publicKey(),
    key,
    ask: { token, min_advance: USDC, expires: now + 7n * day, financier: null },
  }),
).then((r) => log('Offer it for financing', 'OFFERED', r.hash));
const advance = ((await as(factor).quote_max_advance({ key, token })).result.unwrap() * 9n) / 10n;
const pledge = (k: Keypair) => ({ factor: k.publicKey(), key, advance, token, min_level: Level.GovSigned });
const similar = net.success(await as(other).pledge(pledge(other)));
await send(as(factor).pledge(pledge(factor))).then((r) => log('Finance it', 'PLEDGED', r.hash));
await net
  .submitRefused(other, net.callOp(as(other), 'pledge', pledge(other)), similar, 2)
  .then((r) => log('Finance it a second time', 'REFUSED: AlreadyPledged', r.hash));
await send(as(buyer).pay({ payer: buyer.publicKey(), key, amount: 2_000n * USDC, token })).then((r) =>
  log('Pay it in full', 'PAID', r.hash),
);
const record = (await reg.record({ key })).result!;
if (record.status !== Status.Paid || record.owner !== factor.publicKey()) throw new Error('the invoice is not paid');
if (toHex(record.buyer_ref) !== toHex(hiddenBuyerRef(single.made[0]!.blind, buyerGstin)))
  throw new Error('the buyer is not recorded as hidden');

const [byProof, byQr] = [await cost(registered), await cost(opened)];
const limit = await net.instructionLimit();
const bandwidth = (
  await net.server.getLedgerEntries(
    xdr.LedgerKey.configSetting(
      new xdr.LedgerKeyConfigSetting({
        configSettingId: xdr.ConfigSettingId.configSettingContractBandwidthV0,
      }),
    ),
  )
).entries[0]!.val;
if (bandwidth.type !== 'configSetting' || bandwidth.configSetting.type !== 'configSettingContractBandwidthV0')
  throw new Error('no size limit found');
writeResult(net.name === 'testnet' ? 'private_register' : 'private_register_local', {
  network: net.name,
  register: {
    contract: id,
    throwaway: true,
    version: (await reg.version()).result,
    wasm_hash: createHash('sha256').update(code).digest('hex'),
    wasm_bytes: code.length,
    wasm_limit: 131_072,
  },
  proof: {
    system: 'UltraHonk with zero knowledge, on a Noir circuit',
    bytes: proof.proof.length,
    gates,
    verification_key_bytes: readFileSync(`${root}circuits/private-invoice/vk`).length,
  },
  cost: {
    by_proof: byProof,
    by_qr_code: byQr,
    instruction_limit: limit,
    transaction_bytes_limit: bandwidth.configSetting.contractBandwidth.txMaxSizeBytes,
    by_proof_percent_of_limit: Number(((byProof.instructions / limit) * 100).toFixed(1)),
  },
  transaction: { shows: present, does_not_contain: absent },
  steps,
  browser: {
    chromium: version,
    processor: cpus()[0]!.model.trim(),
    one_thread: single.measured,
    several_threads: several.measured,
  },
});
