// A company account lets a clerk confirm debts, but not move money. The company
// signs with a passkey, the clerk with an ordinary Stellar account.
// Usage: node eval/clerk_check.ts [local|testnet]
import { randomBytes } from 'node:crypto';
import { Asset, Config, Contract, nativeToScVal, rpc } from '@stellar/stellar-sdk';
import { MemoryStorage, SmartAccountKit, createCallContractContext, createDelegatedSigner } from '@pledge/wallet';
import { explorerLink } from '@pledge/sdk';
import { softwareAuthenticator } from '../scripts/lib/authenticator.ts';
import { networkArg, networks, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC } from '../scripts/lib/session.ts';

const s = new Session(networkArg());
const { rpcUrl, passphrase } = networks[s.net.name];
if (s.net.name === 'local') Config.setAllowHttp(true);
const { registry, smart_account, tokens } = s.d;
const steps: { who: string; step: string; outcome: string; hash?: string; link?: string }[] = [];
const done = (who: string, step: string, outcome: string, hash?: string) => {
  steps.push({
    who,
    step,
    outcome,
    ...(hash && { hash, ...(s.net.name === 'testnet' && { link: explorerLink('tx', hash) }) }),
  });
  console.log(`${who.padEnd(8)} ${step}: ${outcome} ${hash ?? ''}`);
};
type Outcome = { success: boolean; hash?: string; error?: { message: string } };
const must = (r: Outcome | undefined): string => {
  if (!r?.success || !r.hash) throw new Error(r?.error?.message ?? 'no answer');
  return r.hash;
};

// 1. The company's account, opened with a passkey.
const kit = new SmartAccountKit({
  rpcUrl,
  networkPassphrase: passphrase,
  accountWasmHash: smart_account.wasm_hash,
  webauthnVerifierAddress: smart_account.webauthn_verifier,
  deployerSecret: s.keys.account('deployer').secret(),
  webAuthn: softwareAuthenticator(),
  rpId: 'localhost',
  rpName: 'PLEDGE',
  storage: new MemoryStorage(),
  indexerUrl: false,
  horizonUrl: false,
});
const { contractId: company, submitResult } = await kit.createWallet('PLEDGE', 'Test company', { autoSubmit: true });
done('company', 'Open an account with a passkey', 'done', must(submitResult));

// 2. A rule: the clerk may call the registry for the company, and nothing else.
const clerk = await s.net.fundedKey();
const asClerk = createDelegatedSigner(clerk.publicKey());
const rule = await kit.rules.add(createCallContractContext(registry), 'Accounts clerk', [asClerk], new Map());
done('company', 'Let the clerk call the registry, and only that', 'done', must(await kit.signAndSubmitAdmin(rule)));
const { id } = (await kit.rules.list()).find((r) => r.name === 'Accounts clerk')!;
kit.externalSigners.addFromSecret(clerk.secret());
const byClerk = {
  resolveContextRuleIds: (entry: { rootInvocation: { subInvocations: readonly unknown[] } }) => [
    id,
    ...entry.rootInvocation.subInvocations.map(() => id),
  ],
};
const signer = [{ type: 'wallet' as const, walletAddress: clerk.publicKey(), signer: asClerk }];

// 3. The clerk confirms a debt for the company.
const seller = s.keys.account('seller');
const due = BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400);
const claim = { seller: seller.publicKey(), invoice_ref: randomBytes(32), face: 150n, currency: 'USD', due };
const reader = s.as('deployer');
const ack = await reader.ack({ buyer: company, claim });
const key = ack.result.unwrap();
done(
  'clerk',
  'Confirm a debt of 1.50 USD for the company',
  'done',
  must(await kit.multiSigners.operation(ack, signer, byClerk)),
);
const record = (await reader.record({ key })).result!;
if (record.level !== 1 || record.face !== 150n) throw new Error('the registry holds something else');

// 4. The invoice is financed, and the company gets money to pay it with.
const factor = await s.fund(s.keys.account('factorA'), 2n * USDC);
await s.send(
  s.as(seller).ask({
    seller: seller.publicKey(),
    key,
    ask: { token: tokens.USDC, min_advance: 1n, expires: due, financier: null },
  }),
);
const advance = (await reader.quote_max_advance({ key, token: tokens.USDC })).result.unwrap();
await s.send(s.as(factor).pledge({ factor: factor.publicKey(), key, advance, token: tokens.USDC, min_level: 1 }));
const treasury = await s.fund(s.keys.account('treasury'), 3n * USDC);
await s.net.submit(
  treasury,
  new Contract(new Asset('USDC', s.d.usdc_issuer).contractId(passphrase)).call(
    'transfer',
    nativeToScVal(treasury.publicKey(), { type: 'address' }),
    nativeToScVal(company, { type: 'address' }),
    nativeToScVal(2n * USDC, { type: 'i128' }),
  ),
);
const balance = () => s.net.balance(tokens.USDC, company, seller.publicKey());
const before = await balance();

// 5. The clerk cannot pay with it. The kit shortens errors, so the network's full answer is kept.
let answer = '';
const { simulateTransaction } = rpc.Server.prototype;
rpc.Server.prototype.simulateTransaction = async function (...args) {
  const sim = await simulateTransaction.apply(this, args);
  if (rpc.Api.isSimulationError(sim)) answer = JSON.stringify([sim.error, sim.events.map((e) => e.toJson())]);
  return sim;
};
const attempt = await kit.multiSigners
  .operation(await reader.pay({ payer: company, key, amount: USDC, token: tokens.USDC }), signer, byClerk)
  .catch((e: Error): Outcome => ({ success: false, error: e }));
if (attempt.success) throw new Error('the clerk moved money');
// 3002: no rule covers this call, here the transfer inside the payment.
const code = answer.match(/"error":\{"contract":(\d+)\}/)?.[1];
if (code !== '3002') throw new Error(`refused for another reason: ${answer.slice(0, 3000)}`);
if ((await balance()) !== before) throw new Error('the balance changed');
done('clerk', "Pay the invoice with the company's money", "refused by the company's account", attempt.hash);

// 6. The company can.
const pay = await reader.pay({ payer: company, key, amount: 2n * USDC, token: tokens.USDC });
done(
  'company',
  'Pay the invoice',
  'done',
  must(
    await kit.signAndSubmit(pay, {
      resolveContextRuleIds: (entry: { rootInvocation: { subInvocations: readonly unknown[] } }) => [
        0,
        ...entry.rootInvocation.subInvocations.map(() => 0),
      ],
    }),
  ),
);
if ((await reader.record({ key })).result!.status !== 3) throw new Error('the invoice is not paid');

writeResult(s.net.name === 'testnet' ? 'clerk' : 'clerk_local', {
  network: s.net.name,
  company,
  clerk: clerk.publicKey(),
  rule: 'the clerk may call the registry contract only',
  refusal_code: Number(code),
  device: 'simulated in software',
  steps,
});
