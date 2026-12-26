// Checks this project's claims against Stellar's own public servers. Needs no
// keys and no build, and changes nothing: it only reads and simulates.
// Usage: pnpm verify
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import {
  Account,
  Address,
  Operation,
  type Transaction,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { codeOf, succeeds } from './lib/refusals.ts';

const root = new URL('..', import.meta.url);
const text = (path: string) => readFileSync(new URL(path, root), 'utf8');
const json = (path: string) => JSON.parse(text(path));
const HORIZON = 'https://horizon-testnet.stellar.org';
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
/** The register's error for a document that its signature does not cover. */
const BAD_SIGNATURE = 3;

let wrong = 0;
function say(ok: boolean, claim: string, found: string) {
  if (!ok) wrong++;
  console.log(`${ok ? 'ok   ' : 'WRONG'}  ${claim}\n       ${found}`);
}
/** Runs `tasks` a few at a time. */
async function each<T, R>(items: T[], run: (item: T) => Promise<R>, atOnce = 6): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (let i = next++; i < items.length; i = next++) out[i] = await run(items[i]!);
    }),
  );
  return out;
}
async function patiently<T>(ask: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask();
    } catch (e) {
      if (attempt === 5) throw e;
      await new Promise((done) => setTimeout(done, 1500 * attempt));
    }
  }
}

const d = json('deployments/testnet.json');
const PASSPHRASE = 'Test SDF Network ; September 2015';

/** What a contract answers to a call that is simulated and never sent: a value, or the number of its error. */
async function simulate(op: xdr.Operation, from = NOBODY): Promise<{ value?: any; error?: number }> {
  const tx = new TransactionBuilder(new Account(from, '0'), { fee: '100', networkPassphrase: PASSPHRASE })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const sim = await patiently(() => server.simulateTransaction(tx));
  if (!rpc.Api.isSimulationError(sim)) return { value: scValToNative(sim.result!.retval) };
  const error = /Error\(Contract, #(\d+)\)/.exec(sim.error)?.[1];
  if (!error) throw new Error(sim.error.split('\n')[0]);
  return { error: Number(error) };
}
const ask = (fn: string, ...args: xdr.ScVal[]) =>
  simulate(Operation.invokeContractFunction({ contract: d.registry, function: fn, args }));
const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));
const invoice = (key: string) => bytes(Buffer.from(key, 'hex'));

// 1. The code on the ledger.
const deployed: { name: string; contract: string; on_chain: string; same: boolean }[] =
  json('eval/results/wasm_match.json').contracts;
const waiting = deployed.filter((c) => !c.same).map((c) => c.name);
// Once its waiting period is over, anyone can carry out an announced change of the register's code.
const next: { wasm_hash: string; ready_at: string } | undefined = d.upgrades?.at(-1);
const announced = next && Date.now() >= Date.parse(next.ready_at) ? next.wasm_hash : undefined;
const codes = await each(deployed, async (c) => {
  const code = createHash('sha256')
    .update(await patiently(() => server.getContractWasmByContractId(c.contract)))
    .digest('hex');
  return code === c.on_chain || (c.contract === d.registry && code === announced);
});
say(
  codes.every(Boolean),
  'Every contract runs the code whose hash is recorded here',
  `${codes.filter(Boolean).length} of ${codes.length} contracts match eval/results/wasm_match.json${announced ? ', or the change of the register that was announced' : ''}` +
    (waiting.length
      ? `. The source here builds ${deployed.length - waiting.length} of them. Of the other (${waiting.join(', ')}) it holds the next version`
      : ', and the source here builds all of them'),
);

// 2. The signature check, on the invoice that India's portal publishes as a sample.
const sample = text('fixtures/in/nic_published_sample.jwt').trim();
const inspect = (jwt: string) =>
  ask(
    'inspect',
    Address.fromString(NOBODY).toScVal(),
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('IndiaQr'), bytes(Buffer.from(jwt))]),
  );
const genuine = await inspect(sample);
say(
  genuine.value !== undefined,
  'The contract accepts the government signature on a published Indian e-invoice',
  genuine.value
    ? `signed amount ${Number(genuine.value.face) / 100} ${genuine.value.currency}`
    : `error ${genuine.error}`,
);
const signature = sample.lastIndexOf('.') + 1;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const forged = Array.from({ length: 20 }, () => {
  // The last characters of a part may carry unused bits.
  const at = signature + Math.floor(Math.random() * (sample.length - signature - 4));
  const c = ALPHABET[(ALPHABET.indexOf(sample[at]!) + 1 + Math.floor(Math.random() * 63)) % 64];
  return sample.slice(0, at) + c + sample.slice(at + 1);
});
const answers = await each(forged, inspect);
const refused = answers.filter((a) => a.error === BAD_SIGNATURE).length;
say(
  refused === forged.length,
  'It refuses the same invoice after any one character of the signature changes',
  `${refused} of ${forged.length} random changes refused as a bad signature`,
);

// 3. One invoice, one financier.
const replay = json('eval/results/replay.json');
const record = (await ask('record', invoice(replay.invoice))).value;
const free = (await ask('is_free', invoice(replay.invoice))).value;
say(
  record?.owner && free === false,
  'The invoice of the replay has one owner and nobody else can finance it',
  record ? `owner ${record.owner}, free to finance: ${free}` : 'the register does not know it',
);

// 4. Every transaction that the results name. All of a result file is read, so that a hash in a new place is not missed.
interface Named {
  succeeds: boolean;
  ledger?: number;
  file: string;
}
const TRANSACTIONS = new Set(['hash', 'tx', 'transaction', 'payment', 'mock_tx', 'verify_parse_tx']);
/** What else is written as 64 hexadecimal characters: invoices, buyers and code. */
const OTHERS = new Set([
  'key',
  'invoice',
  'invoice_key',
  'unfinanced_invoice',
  'buyer_ref',
  'financed',
  'wasm_hash',
  'note_wasm_hash',
  'on_chain',
  'built_here',
]);
const expected = new Map<string, Named>();
const unknown: string[] = [];
function collect(value: unknown, file: string, within = '') {
  if (Array.isArray(value)) {
    for (const v of value) collect(v, file, within);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [name, v] of Object.entries(value)) {
    if (typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v)) collect(v, file, name);
    else if (TRANSACTIONS.has(name)) {
      const { ledger } = value as { ledger?: unknown };
      // The same transaction can be named twice, once with its outcome and once with its cost.
      if (!expected.has(v) || 'outcome' in value)
        expected.set(v, { succeeds: succeeds(value), ...(typeof ledger === 'number' && { ledger }), file });
    } else if (!OTHERS.has(name) && within !== 'invoices') unknown.push(`${file}: ${name}`);
  }
}
for (const file of readdirSync(new URL('eval/results/', root)).filter((f) => f.endsWith('.json'))) {
  const r = json(`eval/results/${file}`);
  if (r.network === 'testnet') collect(r, file);
  else if (!r.network) collect(r.networks?.testnet, file);
}
const sampled = text('eval/results/soak_transactions.csv')
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => line.split(',')[3]!)
  .sort(() => Math.random() - 0.5)
  .slice(0, 40);
interface OnLedger {
  successful: boolean;
  ledger: number;
  envelope_xdr: string;
}
const lookup = (hash: string) =>
  patiently(async () => {
    const r = await fetch(`${HORIZON}/transactions/${hash}`);
    if (r.status === 404) return undefined;
    if (!r.ok) throw new Error(`Horizon answered ${r.status}`);
    return (await r.json()) as OnLedger;
  });
const list = [...expected];
const found = await each(list, ([hash]) => lookup(hash));
const holds = ({ succeeds: ok, ledger }: Named, tx?: OnLedger) =>
  tx?.successful === ok && (ledger === undefined || ledger === tx.ledger);
const right = found.filter((tx, i) => holds(list[i]![1], tx)).length;
say(
  right === list.length && !unknown.length,
  'Every transaction named in eval/results is on the ledger, and succeeded or was refused as written',
  `${right} of ${list.length} match; ${found.filter((tx) => tx?.successful === false).length} of them are refusals`,
);
list.forEach(([hash, want], i) => {
  const tx = found[i];
  if (!holds(want, tx))
    console.log(
      `       ${want.file}, ${hash}: expected ${want.succeeds ? 'success' : 'a refusal'}${want.ledger ? ` in ledger ${want.ledger}` : ''}, found ${tx ? `${tx.successful ? 'success' : 'a refusal'} in ledger ${tx.ledger}` : 'nothing'}`,
    );
});
for (const name of unknown) console.log(`       ${name} looks like a transaction, and nothing here checks it`);

// An explorer only shows that a transaction failed. The contract's reason is saved here, and the RPC server keeps it for about a week.
const { refusals } = json('eval/results/refusals.json') as {
  refusals: { hash: string; code: number; outcome: string; event: string }[];
};
const kept = await each(refusals, async ({ hash }) => {
  const tx = await patiently(() => server.getTransaction(hash));
  return tx.status === 'NOT_FOUND' ? 'gone' : codeOf(tx)?.code;
});
const same = refusals.filter(
  (r, i) =>
    kept[i] === r.code &&
    codeOf({ diagnosticEventsXdr: [xdr.DiagnosticEvent.fromXdr(r.event, 'base64')] })?.code === r.code,
).length;
const gone = kept.filter((code) => code === 'gone').length;
const nameOf = Object.fromEntries(
  [...text('contracts/registry/src/errors.rs').matchAll(/(\w+) = (\d+),/g)].map(([, name, code]) => [code, name]),
);
const taken = refusals.filter(
  (r) => r.outcome.endsWith('AlreadyPledged') && nameOf[r.code] === 'AlreadyPledged',
).length;
say(
  same + gone === refusals.length,
  `A refusal has the contract's own reason. ${taken} of the ${refusals.length} saved ones are AlreadyPledged: another financier has the invoice`,
  `${same} are the same on the RPC server${gone ? `, which no longer keeps the other ${gone}` : ''}`,
);
for (const [file, what] of [
  ['two_lenders', 'The second lender of the comparison'],
  ['hidden_sale', 'The second financier of the hidden invoice'],
]) {
  const { hash } = json(`eval/results/${file}.json`).steps.find(
    (s: { outcome: string }) => s.outcome === 'AlreadyPledged',
  );
  const envelope = TransactionBuilder.fromXDR((await lookup(hash))!.envelope_xdr, PASSPHRASE) as Transaction;
  const call = envelope.operations[0] as Operation.InvokeHostFunction;
  // Without the old signatures, which the ledger accepts once.
  const { error } = await simulate(Operation.invokeHostFunction({ func: call.func, auth: [] }), envelope.source);
  say(
    error !== undefined && ['AlreadyPledged', 'Closed'].includes(nameOf[error]!),
    `${what} would be refused again now: its call, simulated`,
    error === undefined
      ? 'the call would go through'
      : `error ${error}, ${nameOf[error]}${nameOf[error] === 'Closed' ? ': somebody has paid the invoice since' : ''}`,
  );
}
const soak = await each(sampled, lookup);
say(
  soak.every((tx) => tx?.successful),
  'The transactions of the load test are on the ledger too',
  `${soak.filter((tx) => tx?.successful).length} of ${sampled.length} drawn at random from ${json('eval/results/soak.json').transactions.toLocaleString('en-US')}`,
);

// 5. The numbers in the documents.
const numbers = spawnSync(process.execPath, ['scripts/readme-numbers.ts', '--check'], { cwd: root, encoding: 'utf8' });
say(
  numbers.status === 0,
  'The numbers in the documents are the ones in eval/results',
  (numbers.stdout + numbers.stderr).trim().split('\n').at(-1)!,
);

console.log(wrong ? `\n${wrong} claims do not hold.` : '\nEverything holds. Nothing here used a key or our servers.');
process.exit(wrong ? 1 : 0);
