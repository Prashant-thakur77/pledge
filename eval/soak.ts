// M5: many full cycles on a network, from registration to the last payment.
// After every transaction the record is compared with what it should be.
// Usage: node eval/soak.ts [local|testnet] [cycles] [lanes]
import { randomBytes } from 'node:crypto';
import type { Keypair } from '@stellar/stellar-sdk';
import type { AssembledTransaction } from '@stellar/stellar-sdk/contract';
import { type ErrorName, Jurisdiction, Status, checkDigit, registryError, toHex, utf8 } from '@pledge/sdk';
import { testGstin, testQr } from '../scripts/lib/invoices.ts';
import { networkArg, sleep, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC } from '../scripts/lib/session.ts';
import { type Lane, inParallel, once, openLanes, persist, random } from './lib/lanes.ts';

const s = Session.withKeys(networkArg());
const CYCLES = Number(process.argv[3] ?? 50);
const LANES = Number(process.argv[4] ?? 10);
const token = s.d.tokens.USDC;
const soon = () => BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400);

interface Expected {
  status: Status;
  owner: string | null;
  advance: bigint;
  owed: bigint;
  paid: bigint;
}
const operations: Record<string, number> = {};
const refusals: Record<string, number> = {};
const endings: Record<string, number> = {};
const violations: string[] = [];
const transactions: string[] = [];
let [done, checks, outdated] = [0, 0, 0];
/** The arbiter is one account, so its calls wait for each other. */
let arbiter: Promise<unknown> = Promise.resolve();

async function cycle(lane: Lane, n: number, ids: { gstin: string; cnpj: string }) {
  const rng = random(20261229 + n);
  // Lender and payer change places, so that the money goes round.
  const [lender, other] = n % 2 ? [lane.a, lane.b] : [lane.b, lane.a];
  const me = lane.seller.publicKey();
  const reader = s.as(lane.seller);
  let key: Uint8Array = new Uint8Array();
  const expected: Expected = { status: Status.Registered, owner: null, advance: 0n, owed: 0n, paid: 0n };

  /** The ledger of the last change. An answer from before it says nothing. */
  let since = 0;

  const current = async <T extends { simulation?: unknown }>(run: () => Promise<T>): Promise<T> => {
    for (let i = 0; ; i++) {
      const tx = await persist(run);
      const { latestLedger } = tx.simulation as { latestLedger: number };
      if (latestLedger >= since) return tx;
      outdated++;
      if (i === 10) throw new Error(`the server stayed at ledger ${latestLedger}, before ${since}`);
      await sleep(1500);
    }
  };
  const send = <T>(call: () => Promise<AssembledTransaction<T>>) => s.send(current(call));
  const actual = async () => (await current(() => reader.record({ key }))).result;
  const matches = async () => {
    const r = await actual();
    return (
      !!r &&
      r.status === expected.status &&
      (r.owner ?? null) === expected.owner &&
      r.advance === expected.advance &&
      r.owed === expected.owed &&
      r.paid === expected.paid &&
      r.paid <= r.owed
    );
  };
  /** Makes a change, then checks the whole record. */
  const change = async (
    name: string,
    change: Partial<Expected>,
    run: () => Promise<{ hash: string; ledger: number }>,
  ) => {
    Object.assign(expected, change);
    const sent = await once(run, matches);
    operations[name] = (operations[name] ?? 0) + 1;
    if (sent) since = sent.ledger;
    if (sent) transactions.push(`${n},${name},${toHex(key)},${sent.hash}`);
    checks++;
    // One server may be a ledger behind another.
    for (let i = 0; !(await matches()); i++) {
      if (i === 6) {
        violations.push(
          `cycle ${n}, ${name}: ${JSON.stringify(await actual(), (_, v) => (typeof v === 'bigint' ? String(v) : v))}`,
        );
        return;
      }
      await sleep(2500);
    }
  };
  const refused = async (names: ErrorName[], run: () => Promise<{ simulation?: unknown }>) => {
    const error = registryError(JSON.stringify((await current(run)).simulation));
    checks++;
    if (!error || !names.includes(error.name))
      violations.push(
        `cycle ${n}: expected ${names.join(' or ')}, got ${error?.name ?? 'success'}, after ledger ${since}`,
      );
    else refusals[error.name] = (refusals[error.name] ?? 0) + 1;
  };

  // 1. Register, with one of three kinds of proof.
  const kind = (['brazil', 'india', 'buyer'] as const)[rng.int(0, 3)]!;
  const due = soon();
  if (kind === 'buyer') {
    const claim = { seller: me, invoice_ref: randomBytes(32), face: BigInt(rng.int(1, 20)), currency: 'USD', due };
    const tx = await persist(() => s.as(other).ack({ buyer: other.publicKey(), claim }));
    key = tx.result.unwrap();
    await change('ack', {}, () => send(() => s.as(other).ack({ buyer: other.publicKey(), claim })));
  } else {
    const body = `352601${ids.cnpj}55001${String(rng.int(1, 999_999_999)).padStart(9, '0')}1${String(n).padStart(8, '0')}`;
    const evidence =
      kind === 'india'
        ? {
            tag: 'IndiaQr' as const,
            values: [
              utf8(
                testQr(
                  {
                    sellerGstin: ids.gstin,
                    buyerGstin: testGstin(),
                    number: `SOAK-${toHex(randomBytes(6))}`,
                    total: rng.int(100, 1500) / 100,
                    issued: new Date(Date.now() - 3 * 86_400_000),
                  },
                  s.keys.testInvoiceKey,
                ),
              ),
            ] as const,
          }
        : {
            tag: 'BrazilNfe' as const,
            values: [
              { chave: utf8(body + checkDigit(body)), buyer_ref: randomBytes(32), face: BigInt(rng.int(5, 100)) },
            ] as const,
          };
    key = (await persist(() => reader.register({ seller: me, evidence, due }))).result.unwrap();
    await change('register', {}, () => send(() => reader.register({ seller: me, evidence, due })));
    await refused(['AlreadyRegistered'], () => reader.register({ seller: me, evidence, due }));
  }

  // 2. Offer and finance it. A second financier is refused, and so is the seller.
  await change('ask', {}, () =>
    send(() => reader.ask({ seller: me, key, ask: { token, min_advance: 1n, expires: due, financier: null } })),
  );
  const quote = (await current(() => reader.quote_max_advance({ key, token }))).result.unwrap();
  await refused(['AdvanceExceedsQuote', 'AmountExceedsSigned'], () =>
    s.as(lender).pledge({ factor: lender.publicKey(), key, advance: quote * 2n + 1n, token, min_level: 0 }),
  );
  const advance = (quote * BigInt(rng.int(50, 101))) / 100n || 1n;
  const pledge = { factor: lender.publicKey(), key, advance, token, min_level: 0 };
  const { owed } = (await current(() => s.as(lender).pledge(pledge))).result.unwrap();
  // The rate may move between the question and the transaction.
  await change('pledge', { status: Status.Pledged, owner: lender.publicKey(), advance, owed }, async () => {
    const sent = await send(() => s.as(lender).pledge(pledge));
    expected.owed = sent.value.owed;
    return sent;
  });
  await refused(['AlreadyPledged'], () => s.as(other).pledge({ ...pledge, factor: other.publicKey() }));
  await refused(['AlreadyPledged'], () =>
    reader.ask({ seller: me, key, ask: { token, min_advance: 1n, expires: due, financier: null } }),
  );

  // 3. Sometimes the position is sold.
  let payer = other;
  if (rng.int(0, 5) === 0) {
    await change('transfer', { owner: other.publicKey() }, () =>
      send(() => s.as(lender).transfer_pledge({ owner: lender.publicKey(), key, new_owner: other.publicKey() })),
    );
    payer = lender;
  }
  const owner = payer === other ? lender : other;

  // 4. Sometimes the buyer disputes. Nothing moves until the arbiter decides.
  if (kind === 'buyer' && rng.int(0, 3) === 0) {
    await change('dispute', { status: Status.Disputed }, () =>
      send(() => s.as(other).dispute({ buyer: other.publicKey(), key, reason: 'goods' })),
    );
    await refused(['Disputed'], () => s.as(payer).pay({ payer: payer.publicKey(), key, amount: 1n, token }));
    const upheld = rng.int(0, 2) === 0;
    const turn = arbiter.then(() =>
      change('resolve', { status: upheld ? Status.Cancelled : Status.Pledged }, () =>
        send(() => s.as('arbiter').resolve({ key, upheld })),
      ),
    );
    arbiter = turn.catch(() => undefined);
    await turn;
    if (upheld) return end('cancelled after a dispute');
  }

  // 5. The end: closed by the owner, or paid in one to four parts.
  if (rng.int(0, 8) === 0) {
    await change('release', { status: Status.Released }, () =>
      send(() => s.as(owner).release({ owner: owner.publicKey(), key })),
    );
    await refused(['NothingOwed', 'Closed'], () =>
      s.as(payer).pay({ payer: payer.publicKey(), key, amount: 1n, token }),
    );
    return end('released');
  }
  for (let left = rng.int(0, 4); left >= 0; left--) {
    const open: bigint = expected.owed - expected.paid;
    // The last payer offers too much. The contract takes only what is owed.
    const amount: bigint =
      left === 0 || open < 4n ? open + BigInt(rng.int(0, 1000)) : (open * BigInt(rng.int(10, 60))) / 100n;
    const paid: bigint = expected.paid + (amount < open ? amount : open);
    await change('pay', { paid, status: paid === expected.owed ? Status.Paid : Status.PartiallyPaid }, () =>
      send(() => s.as(payer).pay({ payer: payer.publicKey(), key, amount, token })),
    );
    if (paid === expected.owed) break;
  }
  await refused(['NothingOwed', 'Closed'], () => s.as(payer).pay({ payer: payer.publicKey(), key, amount: 1n, token }));
  await refused(['AlreadyPledged', 'Closed'], () => s.as(other).pledge({ ...pledge, factor: other.publicKey() }));
  return end('paid');
}
const end = (how: string) => {
  endings[how] = (endings[how] ?? 0) + 1;
};

const lanes = await openLanes(s, LANES, 4n * USDC);
const held = async (keys: Keypair[]) => {
  const amounts: bigint[] = [];
  await inParallel(keys, 10, async (k) => {
    amounts.push((await persist(() => s.usdcBalance(k.publicKey()))) ?? 0n);
  });
  return amounts.reduce((sum, n) => sum + n, 0n);
};
const everyone = lanes.flatMap((l) => [l.seller, l.a, l.b]);
const before = await held(everyone);
const first = (await s.net.server.getLatestLedger()).sequence;
const started = Date.now();
const failures: string[] = [];
let [next, active] = [0, 0];
await Promise.all(
  lanes.map(async (lane, i) => {
    const ids = { gstin: testGstin(), cnpj: `${Date.now()}`.slice(3) + String(i).padStart(4, '0') };
    // Lanes share the binder, but each pays with its own account.
    await persist(() =>
      s.send(
        s
          .as(lane.seller)
          .bind({ account: lane.seller.publicKey(), jurisdiction: Jurisdiction.India, id: s.hashId(ids.gstin) }),
        undefined,
        [s.keys.account('binder')],
      ),
    );
    await persist(() =>
      s.send(
        s
          .as(lane.seller)
          .bind({ account: lane.seller.publicKey(), jurisdiction: Jurisdiction.Brazil, id: s.hashId(ids.cnpj) }),
        undefined,
        [s.keys.account('binder')],
      ),
    );
    while (done + active < CYCLES) {
      const n = next++;
      active++;
      try {
        await cycle(lane, n, ids);
        done++;
      } catch (e) {
        // Not a wrong answer from the contract, but the cycle is incomplete.
        failures.push(
          `cycle ${n}: ${(e instanceof Error ? String(e) : JSON.stringify(e)).split('\n')[0]!.slice(0, 300)}`,
        );
        console.log(failures.at(-1));
        if (failures.length > 20) throw new Error(`too many incomplete cycles:\n${failures.join('\n')}`);
      }
      active--;
      if (done % 50 === 0)
        console.log(
          `${done} cycles, ${violations.length} violations, ${failures.length} incomplete, ${Math.round((Date.now() - started) / 1000)} s`,
        );
    }
  }),
);

// Money only moved between the accounts of the test: none was made or lost.
const after = await held(everyone);
const registryHolds = await persist(() => s.net.balance(token, s.d.registry, lanes[0]!.seller.publicKey()));
if (after !== before) violations.push(`the accounts held ${before} before and ${after} after`);
if (registryHolds !== 0n) violations.push(`the registry holds ${registryHolds}`);
const result = writeResult(s.net.name === 'testnet' ? 'soak' : 'soak_local', {
  network: s.net.name,
  registry: s.d.registry,
  cycles: done,
  incomplete: failures.length,
  accounts: everyone.length,
  transactions: Object.values(operations).reduce((a, b) => a + b, 0),
  record_checks: checks,
  outdated_answers_repeated: outdated,
  violations: violations.length,
  operations,
  endings,
  refused: refusals,
  refused_total: Object.values(refusals).reduce((a, b) => a + b, 0),
  ledgers: { first, last: (await s.net.server.getLatestLedger()).sequence },
  minutes: Math.round((Date.now() - started) / 60_000),
  ...(violations.length && { violation_list: violations }),
  ...(failures.length && { incomplete_list: failures }),
});
if (s.net.name === 'testnet') {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(
    new URL('./results/soak_transactions.csv', import.meta.url),
    `cycle,operation,invoice,transaction\n${transactions.join('\n')}\n`,
  );
}
console.log(JSON.stringify(result, null, 2).slice(0, 1500));
process.exit(violations.length ? 1 : 0);
