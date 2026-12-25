// A passkey account withdraws USDC through the public SEP-24 test anchor.
// The passkey device and the visitor filling in the anchor's form are scripted.
// Usage: node eval/withdraw_check.ts
import { createRequire } from 'node:module';
import { rpc } from '@stellar/stellar-sdk';
import { explorerLink } from '@pledge/sdk';
import { MemoryStorage, Passkeys, postTo } from '@pledge/wallet';
import { ANCHOR, payAnchor, signIn, startWithdrawal, withdrawal } from '../apps/web/src/lib/anchor.ts';
import { withApi } from '../scripts/lib/api.ts';
import { softwareAuthenticator } from '../scripts/lib/authenticator.ts';
import { loadDeployment } from '../scripts/lib/deployment.ts';
import { networks, sleep, writeResult } from '../scripts/lib/net.ts';

const { chromium } = createRequire(new URL('../apps/web/package.json', import.meta.url))('@playwright/test');
const AMOUNT = '2';
const d = loadDeployment('testnet');
const { rpcUrl, passphrase } = networks.testnet;
const net = { server: new rpc.Server(rpcUrl), passphrase };

await withApi('testnet', async (url) => {
  const passkeys = new Passkeys({
    rpcUrl,
    passphrase,
    account: d.smart_account,
    relayUrl: `${url}/api/relay`,
    rpId: 'localhost',
    webAuthn: softwareAuthenticator(),
    storage: new MemoryStorage(),
  });
  const wallet = await passkeys.create('Test seller');
  const gift = (await (
    await fetch(`${url}/api/demo/fund`, { method: 'POST', body: JSON.stringify({ account: wallet.address }) })
  ).json()) as { success: boolean; error?: string };
  if (!gift.success) throw new Error(gift.error);

  const token = await signIn(net, wallet);
  const { url: form, id } = await startWithdrawal(token, wallet.address, AMOUNT);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(form);
  const values: Record<string, string> = {
    amount: AMOUNT,
    name: 'Test',
    surname: 'Seller',
    email: 'test@example.com',
    bank: 'Test bank',
    account: '000',
  };
  for (const [name, value] of Object.entries(values)) await page.locator(`input[name="${name}"]`).fill(value);
  await page.getByRole('button', { name: 'Submit' }).click();

  let state = await withdrawal(token, id);
  for (let i = 0; i < 20 && state.status !== 'pending_user_transfer_start'; i++, state = await withdrawal(token, id))
    await sleep(2000);
  await browser.close();
  const { hash } = await payAnchor(net, d.tokens.USDC, wallet, state, postTo(`${url}/api/relay`));
  for (let i = 0; i < 30 && state.status !== 'completed'; i++, state = await withdrawal(token, id)) await sleep(3000);
  if (state.status !== 'completed') throw new Error(`stopped at ${state.status}: ${state.message}`);
  console.log(
    writeResult('withdrawal', {
      network: 'testnet',
      anchor: ANCHOR,
      label: 'TEST ANCHOR, no real money',
      account: wallet.address,
      sign_in: 'SEP-45',
      transfer: 'SEP-24',
      amount_usdc: Number(AMOUNT),
      status: state.status,
      payment: hash,
      link: explorerLink('tx', hash),
    }),
  );
});
