// Opens a deployment with funded demo accounts.
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk';
import { type Registry, fromHex, identifierHash, Jurisdiction } from '@pledge/sdk';
import { type Deployment, loadDeployment } from './deployment.ts';
import { type Keys, type Role, loadKeys } from './keys.ts';
import { Net, type NetworkName, send } from './net.ts';

export const USDC = 10_000_000n;
export const usdc = (units: bigint) => (Number(units) / 1e7).toFixed(2);

export class Session {
  readonly net: Net;
  readonly d: Deployment;
  readonly keys: Keys;

  constructor(network: NetworkName) {
    this.net = new Net(network);
    this.d = loadDeployment(network);
    this.keys = loadKeys(network);
  }

  as = (who: Role | Keypair): Registry =>
    this.net.registry(this.d.registry, typeof who === 'string' ? this.keys.account(who) : who);

  send: typeof send = (pending, _, cosigners) => send(pending, this.net.passphrase, cosigners);

  hashId = (id: string) => identifierHash(fromHex(this.d.id_salt), id);

  /** Links an identifier to an account. The demo binder approves anything: MOCK. */
  bind(account: Keypair, jurisdiction: Jurisdiction, id: string) {
    const call = this.as('binder').bind({ account: account.publicKey(), jurisdiction, id: this.hashId(id) });
    return this.send(call, undefined, [account]);
  }

  /** Creates the account if needed and gives it at least `amount` of USDC. */
  async fund(key: Keypair, amount = 0n): Promise<Keypair> {
    const { net, d } = this;
    const asset = new Asset('USDC', d.usdc_issuer);
    await net.fund(key);
    const held = await this.usdcBalance(key.publicKey());
    if (held === undefined) await net.submit(key, Operation.changeTrust({ asset }));
    const missing = amount - (held ?? 0n);
    if (missing <= 0n) return key;
    const text = usdc(missing + USDC / 100n);
    if (net.name === 'local') {
      const issuer = this.keys.account('issuer');
      await net.submit(issuer, Operation.payment({ asset, amount: text, destination: key.publicKey() }));
    } else {
      // Testnet USDC is for sale on the testnet exchange, so no faucet is needed.
      // The network drops an offer of more than the account holds without a word.
      await net.submit(key, Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(), sendMax: String(Math.ceil(Number(text) * 2)),
        destination: key.publicKey(), destAsset: asset, destAmount: text, path: [],
      }));
    }
    return key;
  }

  /** `undefined` without a trustline. */
  async usdcBalance(account: string): Promise<bigint | undefined> {
    try {
      return (await this.net.server.getTrustline(account, new Asset('USDC', this.d.usdc_issuer))).balance;
    } catch {
      return undefined;
    }
  }
}
