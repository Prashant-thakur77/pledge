// A new visitor with a passkey and no money registers and offers an invoice.
// The passkey device is simulated in software; everything else is real.
// Usage: node eval/passkey_check.ts [local|testnet]
import { rpc } from '@stellar/stellar-sdk';
import { Jurisdiction, connect, explorerLink, fromHex, identifierHash, utf8 } from '@pledge/sdk';
import { MemoryStorage, Passkeys, type Sent, postTo, send } from '@pledge/wallet';
import { withApi } from '../scripts/lib/api.ts';
import { softwareAuthenticator } from '../scripts/lib/authenticator.ts';
import { loadDeployment } from '../scripts/lib/deployment.ts';
import { call, networkArg, networks, writeResult } from '../scripts/lib/net.ts';

const name = networkArg();
const d = loadDeployment(name);
const { rpcUrl, passphrase } = networks[name];
const net = { server: new rpc.Server(rpcUrl, { allowHttp: name === 'local' }), passphrase };
const registry = connect({ contractId: d.registry, rpcUrl, networkPassphrase: passphrase, allowHttp: name === 'local' });

await withApi(name, async (url) => {
  const steps: { step: string; hash: string; seconds: number; link?: string }[] = [];
  let before = Date.now();
  const done = (step: string, hash: string) => {
    const seconds = Number(((Date.now() - before) / 1000).toFixed(1));
    before = Date.now();
    steps.push({ step, hash, seconds, ...(name === 'testnet' && { link: explorerLink('tx', hash) }) });
    console.log(`${seconds.toFixed(1).padStart(5)} s  ${step}  ${hash}`);
  };

  const passkeys = new Passkeys({
    rpcUrl, passphrase, account: d.smart_account, relayUrl: `${url}/api/relay`, rpId: 'localhost',
    webAuthn: softwareAuthenticator(), storage: new MemoryStorage(),
  });
  const wallet = await passkeys.create('Test seller');
  done('Create the passkey account', wallet.hash!);

  const relay = postTo(`${url}/api/relay`);
  const invoke = <T>(fn: string, args: object, submit = relay): Promise<Sent<T>> => {
    const op = call(d.registry, fn, ...registry.spec.funcArgsToScVals(fn, args));
    if (op.body.type !== 'invokeHostFunction') throw new Error('unreachable');
    return send<T>(net, wallet, op.body.invokeHostFunctionOp.hostFunction, submit);
  };
  const invoice = (await (await fetch(`${url}/api/demo/invoice`, {
    method: 'POST', body: JSON.stringify({ country: 'IN', total: 897.62 }),
  })).json()) as { document: string; identifier: string };

  const bound = await invoke('bind', {
    account: wallet.address, jurisdiction: Jurisdiction.India, id: identifierHash(fromHex(d.id_salt), invoice.identifier),
  }, postTo(`${url}/api/demo/bind`, { identifier: invoice.identifier }));
  done('Link the made-up tax identifier (MOCK binder)', bound.hash);

  const due = BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400);
  const registered = await invoke<Uint8Array>('register', {
    seller: wallet.address, evidence: { tag: 'IndiaQr', values: [utf8(invoice.document)] }, due,
  });
  done('Register the signed invoice', registered.hash);

  const asked = await invoke('ask', {
    seller: wallet.address, key: registered.value, ask: { token: d.tokens.USDC, min_advance: 1n, expires: due, financier: null },
  });
  done('Offer it for financing', asked.hash);

  // The account never held the network's currency, so it cannot have paid.
  const free = (await registry.is_free({ key: registered.value })).result;
  if (!free) throw new Error('the invoice should be free');
  const relayer = name === 'testnet' ? 'OpenZeppelin Channels (testnet)' : 'local sponsor account';
  writeResult(name === 'testnet' ? 'passkey' : 'passkey_local', { network: name, account: wallet.address, relayer, device: 'simulated in software', steps });
});
