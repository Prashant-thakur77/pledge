// M4: from a pasted QR code to a financed invoice, through the same service and
// relay that the site uses. Each run registers, offers and finances one invoice.
// Usage: node eval/latency.ts [local|testnet] [runs] [at once]
import { Keypair } from '@stellar/stellar-sdk';
import { Jurisdiction, type Receipt, connect, utf8 } from '@pledge/sdk';
import { hostCall, keyWallet, postTo, send } from '@pledge/wallet';
import { withApi } from '../scripts/lib/api.ts';
import { testGstin, testQr } from '../scripts/lib/invoices.ts';
import { networkArg, networks, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC } from '../scripts/lib/session.ts';
import { inParallel, openLanes, persist } from './lib/lanes.ts';

const s = Session.withKeys(networkArg());
const RUNS = Number(process.argv[3] ?? 200);
const LANES = Number(process.argv[4] ?? 8);
const token = s.d.tokens.USDC;
const { rpcUrl, passphrase } = networks[s.net.name];
const registry = connect({
  contractId: s.d.registry,
  rpcUrl,
  networkPassphrase: passphrase,
  allowHttp: s.net.name === 'local',
});
const call = (fn: string, args: object) => hostCall(s.d.registry, fn, registry.spec.funcArgsToScVals(fn, args));
const quantile = (values: number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return Number((sorted[Math.ceil(q * sorted.length) - 1]! / 1000).toFixed(1));
};

await withApi(s.net.name, async (api) => {
  const relay = postTo(`${api}/api/relay`);
  const lanes = await openLanes(s, LANES, 4n * USDC);
  const times: { register: number; offer: number; finance: number; total: number }[] = [];
  const failures: string[] = [];
  const ids = new Map<Keypair, string>();
  await inParallel(lanes, LANES, async ({ seller }) => {
    const gstin = testGstin();
    ids.set(seller, gstin);
    await persist(() => s.bind(seller, Jurisdiction.India, gstin));
  });
  let started = 0;
  await Promise.all(
    lanes.map(async ({ seller, a }) => {
      const [from, lender] = [seller, a].map((k) => keyWallet(k, s.net.server, passphrase)) as [
        ReturnType<typeof keyWallet>,
        ReturnType<typeof keyWallet>,
      ];
      while (started < RUNS) {
        const n = started++;
        // Worth a few cents, so that 200 runs need little test money.
        const document = testQr(
          {
            sellerGstin: ids.get(seller)!,
            buyerGstin: testGstin(),
            number: `T-${n}-${Date.now()}`,
            total: 3 + (n % 5),
            issued: new Date(Date.now() - 3 * 86_400_000),
          },
          s.keys.testInvoiceKey,
        );
        const due = BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400);
        const t0 = Date.now();
        try {
          const { value: key } = await send<Uint8Array>(
            s.net,
            from,
            call('register', { seller: from.address, evidence: { tag: 'IndiaQr', values: [utf8(document)] }, due }),
            relay,
          );
          const t1 = Date.now();
          await send(
            s.net,
            from,
            call('ask', { seller: from.address, key, ask: { token, min_advance: 1n, expires: due, financier: null } }),
            relay,
          );
          const t2 = Date.now();
          const advance = (await registry.quote_max_advance({ key, token })).result.unwrap();
          await send<Receipt>(
            s.net,
            lender,
            call('pledge', { factor: lender.address, key, advance, token, min_level: 3 }),
            relay,
          );
          const t3 = Date.now();
          times.push({ register: t1 - t0, offer: t2 - t1, finance: t3 - t2, total: t3 - t0 });
          if (times.length % 20 === 0)
            console.log(`${times.length} runs, last took ${((t3 - t0) / 1000).toFixed(1)} s`);
        } catch (e) {
          failures.push(String(e).split('\n')[0]!.slice(0, 160));
          console.log(failures.at(-1));
        }
      }
    }),
  );
  const of = (k: keyof (typeof times)[number]) => ({
    p50: quantile(
      times.map((t) => t[k]),
      0.5,
    ),
    p95: quantile(
      times.map((t) => t[k]),
      0.95,
    ),
  });
  const result = writeResult(s.net.name === 'testnet' ? 'latency' : 'latency_local', {
    network: s.net.name,
    runs: times.length,
    failed: failures.length,
    at_once: LANES,
    unit: 'seconds',
    total: of('total'),
    register: of('register'),
    offer: of('offer'),
    finance: of('finance'),
    ...(failures.length && { failures }),
  });
  console.log(JSON.stringify(result, null, 2));
});
