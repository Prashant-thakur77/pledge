// Runs random operations, then compares every record, exposure and link in the
// index with what the contract itself says.
// Usage: node eval/indexer_check.ts [local|testnet] [operations]
import { randomBytes, randomInt } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { Jurisdiction, type Registry, checkDigit, registryError, toHex, utf8 } from '@pledge/sdk';
import { withApi } from '../scripts/lib/api.ts';
import { testGstin, testQr } from '../scripts/lib/invoices.ts';
import { networkArg, sleep, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC } from '../scripts/lib/session.ts';

const s = Session.withKeys(networkArg());
const TARGET = Number(process.argv[3] ?? 500);
const token = s.d.tokens.USDC;
const now = () => Math.floor(Date.now() / 1000);
const pick = <T>(list: readonly T[]): T => list[randomInt(list.length)]!;

const people = async (n: number, money: bigint) => {
  const out: Keypair[] = [];
  for (let i = 0; i < n; i++) out.push(await s.fund(Keypair.random(), money));
  return out;
};
const sellers = await people(3, 1n * USDC);
const buyers = await people(2, 3_000n * USDC);
const factors = await people(3, 3_000n * USDC);
const ids = new Map<Keypair, { gstin: string; cnpj: string }>();
for (const [i, seller] of sellers.entries()) {
  const id = { gstin: testGstin(), cnpj: `${Date.now()}`.slice(0, 13) + i };
  await s.bind(seller, Jurisdiction.India, id.gstin);
  await s.bind(seller, Jurisdiction.Brazil, id.cnpj);
  ids.set(seller, id);
}

const keys: Uint8Array[] = [];
const counts: Record<string, number> = {};
let [accepted, refused, raced] = [0, 0, 0];
type Operation = [name: string, run: (r: Registry, me: string) => Promise<unknown>];
const due = () => BigInt(now() + 60 * 86_400);
const keep = async (pending: Promise<{ value: Uint8Array }>) => {
  keys.push(new Uint8Array((await pending).value));
};

const sellerOps = (me: Keypair): Operation[] => [
  [
    'register_plain',
    (r, seller) =>
      keep(
        s.send(
          r.register({
            seller,
            due: due(),
            evidence: {
              tag: 'Unverified',
              values: [
                {
                  commitment: randomBytes(32),
                  buyer_ref: randomBytes(32),
                  face: BigInt(randomInt(1, 5_000)),
                  currency: 'USD',
                },
              ],
            },
          }),
        ),
      ),
  ],
  [
    'register_india',
    (r, seller) =>
      keep(
        s.send(
          r.register({
            seller,
            due: due(),
            evidence: {
              tag: 'IndiaQr',
              values: [
                utf8(
                  testQr(
                    {
                      sellerGstin: ids.get(me)!.gstin,
                      buyerGstin: testGstin(),
                      number: toHex(randomBytes(5)),
                      total: randomInt(1, 5_000),
                      issued: new Date(Date.now() - 3 * 86_400_000),
                    },
                    s.keys.testInvoiceKey,
                  ),
                ),
              ],
            },
          }),
        ),
      ),
  ],
  [
    'register_brazil',
    (r, seller) => {
      const body = `352601${ids.get(me)!.cnpj}55001${String(randomInt(1, 1e9)).padStart(9, '0')}1${String(randomInt(1e8)).padStart(8, '0')}`;
      return keep(
        s.send(
          r.register({
            seller,
            due: due(),
            evidence: {
              tag: 'BrazilNfe',
              values: [
                {
                  chave: utf8(body + checkDigit(body)),
                  buyer_ref: randomBytes(32),
                  face: BigInt(randomInt(1, 50_000)),
                },
              ],
            },
          }),
        ),
      );
    },
  ],
  ...Array<Operation>(4).fill([
    'ask',
    (r, seller) =>
      s.send(
        r.ask({
          seller,
          key: pick(keys),
          ask: randomInt(8) ? { token, min_advance: 1n, expires: due(), financier: null } : null,
        }),
      ),
  ]),
  ['cancel', (r, seller) => s.send(r.cancel({ seller, key: pick(keys) }))],
];
const buyerOps: Operation[] = [
  [
    'ack',
    (r, buyer) =>
      keep(
        s.send(
          r.ack({
            buyer,
            claim: {
              seller: pick(sellers).publicKey(),
              invoice_ref: randomBytes(32),
              face: BigInt(randomInt(1, 5_000)),
              currency: pick(['USD', 'EUR', 'BRL']),
              due: due(),
            },
          }),
        ),
      ),
  ],
  ...Array<Operation>(3).fill([
    'pay',
    (r, payer) => s.send(r.pay({ payer, key: pick(keys), amount: BigInt(randomInt(1, 60)) * USDC, token })),
  ]),
  ['dispute', (r, buyer) => s.send(r.dispute({ buyer, key: pick(keys), reason: 'goods' }))],
];
const factorOps: Operation[] = [
  ...Array<Operation>(6).fill([
    'pledge',
    async (r, factor) => {
      const key = pick(keys);
      const quote = (await r.quote_max_advance({ key, token })).result.unwrap();
      return s.send(r.pledge({ factor, key, advance: quote, token, min_level: 0 }));
    },
  ]),
  [
    'transfer',
    (r, owner) => s.send(r.transfer_pledge({ owner, key: pick(keys), new_owner: pick(factors).publicKey() })),
  ],
  ['release', (r, owner) => s.send(r.release({ owner, key: pick(keys) }))],
];
const arbiterOps: Operation[] = [
  ['resolve', (r) => s.send(r.resolve({ key: pick(keys), upheld: randomInt(2) === 1 }))],
];

async function work(me: Keypair, ops: Operation[], pause = 0) {
  const registry = s.as(me);
  while (accepted < TARGET) {
    const creates = ops !== factorOps && ops !== arbiterOps;
    if (keys.length < 5 && !creates) {
      await sleep(500);
      continue;
    }
    const [name, run] = keys.length < 5 ? ops[0]! : pick(ops);
    try {
      await run(registry, me.publicKey());
      accepted++;
      counts[name] = (counts[name] ?? 0) + 1;
      if (accepted % 50 === 0) console.log(`${accepted} operations accepted, ${refused} refused`);
    } catch (e) {
      // A refusal by the contract is part of the test; anything else is not.
      if (!registryError(e)) {
        // Two people went for the same invoice, and this one came second.
        if (!/^Error: failed: [0-9a-f]{64}$/.test(String(e))) throw e;
        raced++;
      } else refused++;
    }
    if (pause) await sleep(pause);
  }
}

await withApi(s.net.name, async (url) => {
  const started = Date.now();
  await Promise.all([
    ...sellers.map((k) => work(k, sellerOps(k))),
    ...buyers.map((k) => work(k, buyerOps)),
    ...factors.map((k) => work(k, factorOps)),
    work(s.keys.account('arbiter'), arbiterOps, 1000),
  ]);
  const seconds = (Date.now() - started) / 1000;
  const json = async <T>(path: string) => (await (await fetch(url + path)).json()) as T;
  await sleep(6_000);
  await json('/api/stats');

  const reader = s.as('deployer');
  const differences: string[] = [];
  const same = (what: string, chain: unknown, index: unknown) => {
    if (String(chain ?? null) !== String(index ?? null)) differences.push(`${what}: chain ${chain}, index ${index}`);
  };
  type Row = Record<string, string | number | null>;
  for (const key of keys) {
    const hex = toHex(key);
    const [chain, offer, { record: row }] = await Promise.all([
      reader.record({ key }).then((t) => t.result!),
      reader.offer({ key }).then((t) => t.result),
      json<{ record: Row }>(`/api/records/${hex}`),
    ]);
    for (const field of [
      'seller',
      'level',
      'jurisdiction',
      'face',
      'currency',
      'status',
      'owner',
      'token',
      'advance',
      'owed',
      'paid',
      'due',
      'issued',
    ] as const) {
      same(`${hex.slice(0, 8)} ${field}`, chain[field], row?.[field]);
    }
    same(`${hex.slice(0, 8)} buyer_ref`, toHex(new Uint8Array(chain.buyer_ref)), row?.buyer_ref);
    same(`${hex.slice(0, 8)} offered`, Number(offer != null), row?.offered);
  }
  for (const seller of sellers.map((k) => k.publicKey())) {
    const { exposure } = await json<{ exposure: Record<string, string> }>(`/api/seller/${seller}/exposure`);
    for (const currency of ['USD', 'EUR', 'BRL', 'INR']) {
      same(`exposure ${currency}`, (await reader.exposure({ seller, currency })).result, exposure[currency] ?? 0);
    }
  }
  const result = writeResult('indexer', {
    network: s.net.name,
    operations: accepted,
    refused_by_contract: refused,
    lost_races: raced,
    by_operation: counts,
    invoices_compared: keys.length,
    sellers_compared: sellers.length,
    differences: differences.length,
    seconds: Math.round(seconds),
  });
  console.log(JSON.stringify(result, null, 1), differences.slice(0, 10));
  if (differences.length > 0) process.exitCode = 1;
});
