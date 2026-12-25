// The race: many lenders send money for one invoice within a few seconds. Every
// one of them asked first and was told that the invoice is free, so nothing but
// the contract stands between the seller and twenty payments.
// Usage: node eval/race.ts [local|testnet] [races] [lenders]
import { Keypair, type Transaction } from '@stellar/stellar-sdk';
import { Status, explorerLink, registryError, toHex, utf8 } from '@pledge/sdk';
import { networkArg, sleep, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC, usdc } from '../scripts/lib/session.ts';
import { inParallel, openLanes, persist } from './lib/lanes.ts';

const s = Session.withKeys(networkArg());
const RACES = Number(process.argv[3] ?? 5);
const LENDERS = Number(process.argv[4] ?? 20);
const token = s.d.tokens.USDC;
const { server } = s.net;

const lenders = (await openLanes(s, Math.ceil(LENDERS / 2), 3n * USDC)).flatMap((l) => [l.a, l.b]).slice(0, LENDERS);
const seller = await s.fund(Keypair.random(), USDC);
const me = seller.publicKey();
const cash = async (who: string) => (await persist(() => s.usdcBalance(who))) ?? 0n;
const holdings = async () => {
  const all = new Map<string, bigint>();
  await inParallel([seller, ...lenders], 10, async (k) => {
    all.set(k.publicKey(), await cash(k.publicKey()));
  });
  return all;
};
/** Asks again while a server has not seen the last step. */
async function settled<T>(read: () => Promise<T | undefined>): Promise<T> {
  let why: unknown;
  for (let i = 0; i < 30; i++) {
    const value = await persist(read).catch((e: unknown) => {
      why = e;
      return undefined;
    });
    if (value !== undefined) return value;
    await sleep(1500);
  }
  throw new Error('the network does not show the last step', { cause: why });
}

interface Entry {
  lender: string;
  outcome: string;
  ledger: number;
  order: number;
  fee_xlm: number;
  hash: string;
  link?: string;
}

async function race(n: number) {
  const document = await s.testInvoice(seller, 100 + n, `RACE-${n}-${Date.now()}`);
  const due = BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400);
  const key = (
    await s.send(s.as(seller).register({ seller: me, evidence: { tag: 'IndiaQr', values: [utf8(document)] }, due }))
  ).value;
  // Offered to every lender.
  await settled(async () => (await s.as(seller).record({ key })).result ?? undefined);
  await s.send(s.as(seller).ask({ seller: me, key, ask: { token, min_advance: 1n, expires: due, financier: null } }));
  const quote = (await s.as(seller).quote_max_advance({ key, token })).result.unwrap();
  const advance = (quote * 99n) / 100n;

  // Every lender asks, hears that the call would succeed, and signs.
  const calls = new Map<string, Transaction>();
  await inParallel(lenders, 10, async (k) => {
    const tx = await settled(async () => {
      const made = await s
        .as(k)
        .pledge({ factor: k.publicKey(), key, advance, token, min_level: 3 }, { fee: '100000' });
      if (made.result.isErr()) throw new Error(`refused before the start: ${made.result.unwrapErr().message}`);
      return made;
    });
    await tx.sign({ force: true });
    calls.set(k.publicKey(), tx.signed!);
  });
  const before = await holdings();

  // The start: a ledger has just closed, so all calls have the same time to reach the next one.
  // Connections are opened before it, because that takes longer than the calls.
  await Promise.all(lenders.map(() => persist(() => server.getLatestLedger())));
  const { sequence } = await server.getLatestLedger();
  while ((await server.getLatestLedger()).sequence === sequence) await sleep(150);
  const start = performance.now();
  await Promise.all(
    [...calls].map(async ([, tx]) => {
      for (let i = 0; i < 5; i++) {
        const sent = await persist(() => server.sendTransaction(tx));
        if (sent.status === 'PENDING' || sent.status === 'DUPLICATE') return;
        if (sent.status !== 'TRY_AGAIN_LATER')
          throw new Error(`rejected: ${JSON.stringify(sent.errorResult ?? sent.status)}`);
        await sleep(500);
      }
      throw new Error('the network did not take a call');
    }),
  );
  const sentWithin = performance.now() - start;

  const entries: Entry[] = [];
  await inParallel([...calls], 10, async ([lender, tx]) => {
    const hash = toHex(tx.hash());
    const done = await persist(() => server.pollTransaction(hash, { attempts: 60 }));
    if (done.status === 'NOT_FOUND') throw new Error(`never reached a ledger: ${hash}`);
    const told = (done.diagnosticEventsXdr ?? [])
      .map((e) => /"contract":(\d+)/.exec(JSON.stringify(e.toJson()))?.[1])
      .find(Boolean);
    const why = registryError(`Error(Contract, #${told})`)?.name;
    entries.push({
      lender,
      outcome: done.status === 'SUCCESS' ? 'PLEDGED' : (why ?? 'UNKNOWN'),
      ledger: done.ledger,
      order: done.applicationOrder,
      fee_xlm: Number(done.resultXdr.feeCharged) / 1e7,
      hash,
      ...(s.net.name === 'testnet' && { link: explorerLink('tx', hash) }),
    });
  });
  entries.sort((a, b) => a.ledger - b.ledger || a.order - b.order);

  const record = await settled(async () => {
    const r = (await s.as(seller).record({ key })).result;
    return r?.status === Status.Pledged ? r : undefined;
  });
  const after = await holdings();
  const winners = entries.filter((e) => e.outcome === 'PLEDGED');
  const problems = [
    ...(winners.length === 1 ? [] : [`${winners.length} winners`]),
    ...(record.owner === winners[0]?.lender ? [] : ['the register names somebody else']),
    ...entries
      .filter((e) => e.outcome !== 'PLEDGED' && e.outcome !== 'AlreadyPledged')
      .map((e) => `${e.hash} ended as ${e.outcome}`),
    ...entries
      .filter((e) => before.get(e.lender)! - after.get(e.lender)! !== (e === winners[0] ? advance : 0n))
      .map((e) => `the balance of ${e.lender} is wrong`),
    ...(after.get(me)! - before.get(me)! === advance ? [] : ['the seller did not get exactly one advance']),
  ];
  const ledgers = [...new Set(entries.map((e) => e.ledger))];
  console.log(
    `race ${n}: ${winners.length} paid, ${entries.length - winners.length} refused, in ${ledgers.length} ledger(s), sent within ${Math.round(sentWithin)} ms${problems.length ? `. PROBLEMS: ${problems.join('; ')}` : ''}`,
  );

  // The buyer pays, and only the winner gets the money.
  const payer = [...lenders.slice(n), ...lenders].find((k) => k.publicKey() !== winners[0]?.lender)!;
  await s.send(s.as(payer).pay({ payer: payer.publicKey(), key, amount: record.owed, token }));
  return {
    invoice: toHex(key),
    advance_usdc: Number(advance) / 1e7,
    lenders: entries.length,
    paid: winners.length,
    refused: entries.length - winners.length,
    sent_within_ms: Math.round(sentWithin),
    ledgers,
    problems,
    entries,
  };
}

const races: Awaited<ReturnType<typeof race>>[] = [];
for (let n = 1; n <= RACES; n++) races.push(await race(n));
const problems = races.flatMap((r) => r.problems);
const sum = (of: (r: (typeof races)[number]) => number) => races.reduce((a, r) => a + of(r), 0);
writeResult(s.net.name === 'testnet' ? 'race' : 'race_local', {
  network: s.net.name,
  registry: s.d.registry,
  seller: me,
  invoices: 'signed with a TEST key',
  lenders: LENDERS,
  races: races.length,
  paid: sum((r) => r.paid),
  refused: sum((r) => r.refused),
  problems: problems.length,
  in_one_ledger: races.filter((r) => r.ledgers.length === 1).length,
  offered_usdc: sum((r) => r.advance_usdc * r.lenders),
  moved_usdc: sum((r) => r.advance_usdc * r.paid),
  highest_fee_of_a_refusal_xlm: Math.max(
    ...races.flatMap((r) => r.entries.filter((e) => e.outcome !== 'PLEDGED').map((e) => e.fee_xlm)),
  ),
  runs: races,
});
console.log(
  `${races.length} races: ${sum((r) => r.paid)} paid, ${sum((r) => r.refused)} refused, ${problems.length} problems. The seller was offered ${usdc(BigInt(Math.round(sum((r) => r.advance_usdc * r.lenders) * 1e7)))} USDC`,
);
process.exit(problems.length ? 1 : 0);
