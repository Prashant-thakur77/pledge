// Has the underwriter agent work through the sample batch with real testnet
// payments, then looks up every payment on the ledger.
// Usage: node eval/x402_check.ts
import { readFileSync } from 'node:fs';
import { Address, TransactionBuilder, scValToNative } from '@stellar/stellar-sdk';
import { Level } from '@pledge/sdk';
import type { Application } from '../agents/underwriter/src/decide.ts';
import { memo } from '../agents/underwriter/src/memo.ts';
import { Underwriter } from '../agents/underwriter/src/underwrite.ts';
import { withApi } from '../scripts/lib/api.ts';
import { loadDeployment } from '../scripts/lib/deployment.ts';
import { Net, root, writeResult } from '../scripts/lib/net.ts';
import { loadKeys } from '../scripts/lib/keys.ts';

const EXTRA_CHECKS = 20;
const net = new Net('testnet');
const d = loadDeployment('testnet');
const keys = loadKeys('testnet');
const agentKey = keys.account('agent');
const payee = keys.account('payee').publicKey();
const rules = { minLevel: Level.GovSigned, minDays: 7 };
const batch = JSON.parse(readFileSync(`${root}fixtures/batch.json`, 'utf8')) as Application[];
const costs = JSON.parse(readFileSync(`${root}eval/results/costs.json`, 'utf8')) as {
  operations: Record<string, { fee_xlm: number }>;
};

/** Reads a payment back from the ledger. */
async function payment(hash: string) {
  const tx = await net.server.getTransaction(hash);
  if (tx.status !== 'SUCCESS') throw new Error(`payment ${hash} is ${tx.status}`);
  const parsed = TransactionBuilder.fromXDR(tx.envelopeXdr, net.passphrase);
  const inner = 'innerTransaction' in parsed ? parsed.innerTransaction : parsed;
  const [op] = inner.operations;
  if (op?.type !== 'invokeHostFunction' || op.func.type !== 'hostFunctionTypeInvokeContract')
    throw new Error(`${hash} is not a contract call`);
  const { contractAddress, functionName, args } = op.func.invokeContract;
  const [from, to, amount] = args.map((a) => scValToNative(a) as unknown);
  return {
    token: Address.fromScAddress(contractAddress).toString(),
    fn: String(functionName),
    from,
    to,
    amount: BigInt(amount as bigint),
    fee: BigInt(tx.resultXdr.feeCharged),
    source: inner.source,
  };
}

const xlm = async () => (await net.server.getAccountEntry(agentKey.publicKey())).balance;
const at = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!;

await withApi('testnet', async (api) => {
  const start = (checkBudget: number, advanceBudget: number) =>
    Underwriter.start({ api, key: agentKey, checkBudget, advanceBudget, rules });

  const unpaid = await fetch(`${api}/v1/check/${d.showcase!.free.key}`);
  if (unpaid.status !== 402) throw new Error(`an unpaid check answered ${unpaid.status}`);

  // The batch, plus one invoice that the agent may really take.
  const offer = (await (await fetch(`${api}/api/demo/offer`, { method: 'POST' })).json()) as {
    seller: string;
    document: string;
  };
  const agent = await start(0.01, 2);
  const outcomes = [];
  const before = await xlm();
  for (const a of [...batch, { name: 'Invoice on offer to everyone', ...offer, advance: 2 }]) {
    const outcome = await agent.run(a);
    console.log(`${outcome.decision.accept ? 'accept ' : 'decline'}  ${a.name}  ${outcome.decision.reasons[0]}`);
    outcomes.push(outcome);
  }

  // Enough further checks to say how long one takes.
  const more = await start(EXTRA_CHECKS * 0.001, 0);
  for (let i = 0; i < EXTRA_CHECKS; i++) outcomes.push(await more.run(batch[0]!));
  const overBudget = await more.run(batch[0]!);
  if (overBudget.payment || !overBudget.facts.unpaid) throw new Error('the agent paid more than its budget');
  const after = await xlm();

  const paid = outcomes.flatMap((o) => (o.payment ? [o.payment] : []));
  const onLedger = [];
  for (const p of paid) {
    const t = await payment(p.hash);
    const right =
      t.token === d.tokens.USDC &&
      t.fn === 'transfer' &&
      t.from === agentKey.publicKey() &&
      t.to === payee &&
      Number(t.amount) / 1e7 === p.usdc &&
      t.source !== agentKey.publicKey();
    if (!right) throw new Error(`payment ${p.hash} does not match its receipt`);
    onLedger.push(t);
  }
  const seconds = paid.map((p) => p.seconds).sort((a, b) => a - b);
  const fees = onLedger.map((t) => Number(t.fee) / 1e7).sort((a, b) => a - b);
  const main = outcomes.slice(0, batch.length + 1);
  writeResult('x402', {
    network: 'testnet',
    scheme: 'exact',
    agent: agentKey.publicKey(),
    payee,
    price_usdc: paid[0]!.usdc,
    payments: paid.length,
    confirmed_on_ledger: onLedger.length,
    seconds: { p50: Number(at(seconds, 0.5).toFixed(1)), p95: Number(at(seconds, 0.95).toFixed(1)) },
    network_fee_xlm: { median: at(fees, 0.5), paid_by: 'the payment facilitator' },
    agent_xlm_spent: Number(before - after) / 1e7,
    pledge_fee_xlm: costs.operations.pledge!.fee_xlm,
    over_budget: overBudget.facts.unpaid,
    applications: main.map((o) => ({
      name: o.application.name,
      asked_usdc: o.application.advance,
      accepted: o.decision.accept,
      reason: o.decision.reasons[0],
      ...(o.payment && { payment: o.payment.hash }),
      ...(o.financed && 'hash' in o.financed && { financed: o.financed.hash }),
    })),
  });
  console.log(memo(main, agent.spent).split('\n').slice(0, 5).join('\n'));
});
