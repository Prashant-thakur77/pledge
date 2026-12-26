// Repeats a sample of the fraud stream on testnet and compares every decision
// with the full local run. Run eval/fraud/run.sh first.
// Usage: node eval/testnet_sample.ts [local|testnet] [requests] [lanes]
// PLEDGE_DEPLOYMENT=<file> runs it on another register than the public one.
import { createHash, createSign, generateKeyPairSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import type { Keypair } from '@stellar/stellar-sdk';
import type { AssembledTransaction } from '@stellar/stellar-sdk/contract';
import { type ErrorName, type Evidence, Jurisdiction, registryError, toHex, utf8 } from '@pledge/sdk';
import { networkArg, root, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC } from '../scripts/lib/session.ts';
import { Follower, openLanes, random } from './lib/lanes.ts';

const MONTH = '202402';
const PER_CELL = 60;
/** A hundredth of a cent. The decision does not depend on the amount moved. */
const TOKEN_ADVANCE = 1_000n;
const s = Session.withKeys(networkArg());
const TOTAL = Number(process.argv[3] ?? 2000);
const LANES = Number(process.argv[4] ?? 25);
const token = s.d.tokens.USDC;

type Form = 'access_key' | 'signed';
interface Request {
  id: number;
  kind: string;
  base: number;
  date: string;
  seller: string;
  buyer: string;
  key: string;
  cents: bigint;
  stated: bigint;
}
const table = (path: string) =>
  readFileSync(`${root}target/eval/${path}_${MONTH}.csv`, 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(','));
const stream: Request[] = table('stream').map((f) => ({
  id: Number(f[0]),
  kind: f[1]!,
  base: Number(f[2]),
  date: f[3]!,
  seller: f[4]!,
  buyer: f[5]!,
  key: f[6]!,
  cents: BigInt(f[7]!),
  stated: BigInt(f[8]!),
}));
const local = new Map(table('decisions').map((f) => [`${f[0]}/${f[1]}`, f[2] ?? '']));

// --- The sample: every kind of fraud in both forms, then honest requests of
// --- all sizes. A fraud that needs an earlier honest sale brings it along.
const rng = random(20261229);
const shuffled = <T>(list: T[]) =>
  list
    .map((v) => [rng.next(), v] as const)
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v);
const honest = new Map(stream.filter((r) => r.kind === 'honest').map((r) => [r.base, r]));
const chosen = new Map<string, { r: Request; form: Form }>();
const add = (r: Request, form: Form) => chosen.set(`${r.id}/${form}`, { r, form });
const AFTER = new Set(['sold_twice', 'sold_after_part_payment', 'raised_and_resold', 'renumbered', 'reissued']);
const perCell = Math.max(1, Math.round((PER_CELL * TOTAL) / 2000));
for (const kind of new Set(stream.filter((r) => r.kind !== 'honest').map((r) => r.kind))) {
  shuffled(stream.filter((r) => r.kind === kind))
    .slice(0, perCell * 2)
    .forEach((r, i) => {
      const form = i % 2 ? 'signed' : 'access_key';
      if (AFTER.has(kind)) add(honest.get(r.base)!, form);
      add(r, form);
    });
}
const bySize = [...honest.values()].sort((a, b) => (a.cents < b.cents ? -1 : 1));
const missing = Math.max(0, TOTAL - chosen.size);
for (let i = 0; i < missing; i++) {
  const slice = bySize.slice(
    Math.floor((i * bySize.length) / missing),
    Math.floor(((i + 1) * bySize.length) / missing),
  );
  const form = i % 2 ? 'signed' : 'access_key';
  const r = slice.find((x) => !chosen.has(`${x.id}/${form}`));
  if (r) add(r, form);
}
const groups = new Map<string, { r: Request; form: Form }[]>();
for (const c of [...chosen.values()].sort((a, b) => a.r.id - b.r.id)) {
  groups.set(c.r.seller, [...(groups.get(c.r.seller) ?? []), c]);
}

// --- Documents, made the same way as in contracts/registry/tests/fraud_stream.rs ---
const own = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
}).privateKey;
const b64 = (text: string) => Buffer.from(text).toString('base64url');
const sha256 = (text: string) => createHash('sha256').update(text).digest();
function payload(r: Request, cents: bigint, number: string): string {
  const day = r.date.slice(8);
  const data =
    `{"SellerGstin":"0${r.seller}","BuyerGstin":"0${r.buyer}","DocNo":"${number}","DocTyp":"INV","DocDt":"${day}/10/2026",` +
    `"TotInvVal":${cents / 100n}.${String(cents % 100n).padStart(2, '0')},"ItemCnt":1,"MainHsnCode":"9983","Irn":"${sha256(r.seller + number).toString('hex')}","IrnDt":"2026-10-${day} 10:00:00"}`;
  return JSON.stringify({ iss: 'TEST', data });
}
function jws(text: string, key = s.keys.testInvoiceKey): string {
  const signed = `${b64('{"alg":"RS256","kid":"TEST-PLEDGE-1","typ":"JWT"}')}.${b64(text)}`;
  return `${signed}.${createSign('RSA-SHA256').update(signed).sign(key).toString('base64url')}`;
}
const withSignatureOf = (shown: string, genuine: string) => {
  const [header, body] = jws(shown).split('.');
  return `${header}.${body}.${jws(genuine).split('.')[2]}`;
};
function evidence(r: Request, form: Form): Evidence {
  if (form === 'access_key') {
    return { tag: 'BrazilNfe', values: [{ chave: utf8(r.key), buyer_ref: sha256(r.buyer), face: r.stated }] };
  }
  const number = r.key.slice(22, 34);
  const shown = payload(r, r.stated, number);
  const text =
    r.kind === 'renumbered'
      ? withSignatureOf(shown, payload(r, r.cents, '1'))
      : r.kind.startsWith('raised')
        ? withSignatureOf(shown, payload(r, r.cents, number))
        : r.kind.startsWith('invented')
          ? jws(shown, own)
          : jws(shown);
  return { tag: 'IndiaQr', values: [utf8(text)] };
}

// --- One request. Returns the error that stopped it, or the transaction that paid. ---
type Result = { error: ErrorName } | { key: string; hash: string };
const sold = new Map<string, Uint8Array>();
async function decide(
  { r, form }: { r: Request; form: Form },
  view: Follower,
  seller: Keypair,
  lender: Keypair,
  payer: Keypair,
): Promise<Result> {
  const me = seller.publicKey();
  const [desk, factor] = [s.as(seller), s.as(lender)];
  const due = BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400);
  /** The contract's answer to a simulation: its value or its error. */
  const ask = async <T>(
    run: () => Promise<{ result: unknown; simulation?: unknown }>,
  ): Promise<{ value: T } | { error: ErrorName }> => {
    const tx = await view.current(run);
    const refused = registryError(JSON.stringify(tx.simulation));
    return refused ? { error: refused.name } : { value: (tx.result as { unwrap(): T }).unwrap() };
  };
  const send = <T>(call: () => Promise<AssembledTransaction<T>>) => s.send(view.current(call));
  const record = async (key: Uint8Array) => (await view.current(() => desk.record({ key }))).result;
  const register = async (proof: Evidence): Promise<{ value: Uint8Array } | { error: ErrorName }> => {
    const call = { seller: me, evidence: proof, due };
    const answer = await ask<Uint8Array>(() => desk.register(call));
    if ('error' in answer) return answer;
    await view.change(
      () => send(() => desk.register(call)),
      async () => (await record(answer.value)) != null,
    );
    return answer;
  };
  const finance = async (key: Uint8Array, share: [bigint, bigint] = [1n, 1n]): Promise<Result> => {
    const offer = { seller: me, key, ask: { token, min_advance: 1n, expires: due, financier: null } };
    const offered = await ask(() => desk.ask(offer));
    if ('error' in offered) return offered;
    await view.change(
      () => send(() => desk.ask(offer)),
      async () => (await view.current(() => desk.offer({ key }))).result != null,
    );
    const quote = await ask<bigint>(() => desk.quote_max_advance({ key, token }));
    if ('error' in quote) return quote;
    // Only a request for too much has to name its real amount.
    const wanted =
      share[0] > share[1]
        ? (quote.value * share[0]) / share[1]
        : quote.value < TOKEN_ADVANCE
          ? quote.value
          : TOKEN_ADVANCE;
    const pledge = { factor: lender.publicKey(), key, advance: wanted || 1n, token, min_level: 0 };
    const allowed = await ask(() => factor.pledge(pledge));
    if ('error' in allowed) return allowed;
    const sent = await view.change(
      () => send(() => factor.pledge(pledge)),
      async () => (await record(key))?.owner === lender.publicKey(),
    );
    return { key: toHex(key), hash: sent?.hash ?? '' };
  };
  const slot = `${r.base}/${form}`;
  if (['sold_twice', 'sold_after_part_payment', 'raised_and_resold'].includes(r.kind)) {
    const key = sold.get(slot)!;
    if (r.kind === 'sold_after_part_payment') {
      const { owed } = (await record(key))!;
      const half = owed / 2n < TOKEN_ADVANCE ? owed / 2n || 1n : TOKEN_ADVANCE;
      await view.change(
        () => send(() => s.as(payer).pay({ payer: payer.publicKey(), key, amount: half, token })),
        async () => (await record(key))!.paid > 0n,
      );
    }
    const again = await register(evidence(r, form));
    return 'value' in again ? finance(again.value) : finance(key, [r.stated, r.cents]);
  }
  if (r.kind === 'raised_before_sale' && form === 'signed') {
    const altered = await register(evidence(r, form));
    if ('value' in altered) return finance(altered.value);
    const genuine = await register(evidence({ ...r, kind: 'honest', stated: r.cents }, form));
    return 'error' in genuine ? genuine : finance(genuine.value, [r.stated, r.cents]);
  }
  if (r.kind === 'collusion' && form === 'access_key') {
    const claim = { seller: me, invoice_ref: sha256(r.key), face: r.stated, currency: 'BRL', due };
    const acked = await ask<Uint8Array>(() => s.as(payer).ack({ buyer: payer.publicKey(), claim }));
    if ('error' in acked) return acked;
    await view.change(
      () => send(() => s.as(payer).ack({ buyer: payer.publicKey(), claim })),
      async () => (await record(acked.value)) != null,
    );
    return finance(acked.value);
  }
  const registered = await register(evidence(r, form));
  if ('error' in registered) return registered;
  const result = await finance(registered.value);
  if (r.kind === 'honest') sold.set(slot, registered.value);
  return result;
}

const lanes = await openLanes(s, LANES, 2n * USDC);
console.log(`${chosen.size} requests from ${groups.size} sellers`);
const lines: string[] = [];
const different: string[] = [];
const incomplete: string[] = [];
const cells: Record<string, { n: number; refused: number }> = {};
const started = Date.now();
const queue = [...groups.entries()];
let [next, settled] = [0, 0];
const views: Follower[] = [];
await Promise.all(
  lanes.map(async ({ seller, a, b }) => {
    const view = new Follower();
    views.push(view);
    while (next < queue.length) {
      const [id, requests] = queue[next++]!;
      try {
        const bindings: [Jurisdiction, string][] = [];
        if (requests.some((c) => c.form === 'access_key')) bindings.push([Jurisdiction.Brazil, id]);
        if (requests.some((c) => c.form === 'signed')) bindings.push([Jurisdiction.India, `0${id}`]);
        for (const [jurisdiction, number] of bindings) {
          const bound = async () =>
            (await view.current(() => s.as(seller).binding({ jurisdiction, id: s.hashId(number) }))).result ===
            seller.publicKey();
          if (await bound()) continue;
          await view.change(
            () =>
              s.send(
                s.as(seller).bind({ account: seller.publicKey(), jurisdiction, id: s.hashId(number) }),
                undefined,
                [s.keys.account('binder')],
              ),
            bound,
          );
        }
        for (const c of requests) {
          const result = await decide(c, view, seller, a, b);
          const error = 'error' in result ? result.error : '';
          const expected = local.get(`${c.r.id}/${c.form}`);
          if (error !== expected)
            different.push(
              `${c.r.id}/${c.form} ${c.r.kind}: testnet ${error || 'accepted'}, local ${expected || 'accepted'}`,
            );
          const cell = (cells[`${c.r.kind}/${c.form}`] ??= { n: 0, refused: 0 });
          cell.n++;
          if (error) cell.refused++;
          lines.push(
            [
              c.r.id,
              c.r.kind,
              c.form,
              error ? 'refused' : 'financed',
              error,
              'key' in result ? result.key : '',
              'key' in result ? result.hash : '',
            ].join(),
          );
          if (++settled % 100 === 0)
            console.log(
              `${settled} requests, ${different.length} different, ${incomplete.length} incomplete, ${Math.round((Date.now() - started) / 1000)} s`,
            );
        }
      } catch (e) {
        incomplete.push(`seller group of ${requests.length}: ${String(e).split('\n')[0]!.slice(0, 200)}`);
        if (incomplete.length > 40) throw new Error(incomplete.join('\n'));
      }
    }
  }),
);
const suffix = s.net.name === 'testnet' ? '' : '_local';
const result = writeResult(`testnet_sample${suffix}`, {
  network: s.net.name,
  registry: s.d.registry,
  wasm_hash: s.d.wasm_hash,
  month: MONTH,
  requests: settled,
  sellers: groups.size,
  same_decision: settled - different.length,
  different: different.length,
  incomplete: incomplete.length,
  financed: lines.filter((l) => l.includes(',financed,')).length,
  refused: lines.filter((l) => l.includes(',refused,')).length,
  outdated_answers_repeated: views.reduce((sum, v) => sum + v.repeated, 0),
  minutes: Math.round((Date.now() - started) / 60_000),
  cells: Object.fromEntries(Object.entries(cells).sort()),
  ...(different.length && { difference_list: different }),
  ...(incomplete.length && { incomplete_list: incomplete }),
});
if (!suffix) {
  lines.sort((x, y) => Number.parseInt(x, 10) - Number.parseInt(y, 10));
  writeFileSync(
    `${root}eval/results/testnet_sample.csv`,
    `request,kind,document,decision,error,invoice,transaction\n${lines.join('\n')}\n`,
  );
}
console.log(JSON.stringify(result, null, 2));
