// Opens a deployment with funded demo accounts.
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk';
import { type Registry, fromHex, identifierHash, Jurisdiction } from '@pledge/sdk';
import { hostCall, keyWallet, postTo, send as sendSponsored } from '@pledge/wallet';
import { type Deployment, loadDeployment } from './deployment.ts';
import { testGstin, testQr } from './invoices.ts';
import { type Keys, type Role, loadKeys } from './keys.ts';
import { Net, type NetworkName, send, sleep } from './net.ts';

/** Plays the binder and the issuer of TEST invoices for anyone without the keys of the deployment. MOCK. */
const DEMO = process.env.DEMO_URL ?? 'https://pledge.prashantthakur.dev';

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

  /** Opens a deployment for a script that signs as its binder or with its TEST invoice key. */
  static withKeys(network: NetworkName): Session {
    const s = new Session(network);
    if (s.hasKeys) return s;
    console.error(
      `This script needs the private keys of the ${network} deployment. Start \`pnpm demo\` and run it with "local" instead.`,
    );
    process.exit(1);
  }

  /** False for someone who cloned the repository: the keys in .local/ are then new. */
  get hasKeys(): boolean {
    return this.keys.account('binder').publicKey() === this.d.roles.binder;
  }

  as = (who: Role | Keypair): Registry =>
    this.net.registry(this.d.registry, typeof who === 'string' ? this.keys.account(who) : who);

  send: typeof send = (pending, _, cosigners) => send(pending, this.net.passphrase, cosigners);

  hashId = (id: string) => identifierHash(fromHex(this.d.id_salt), id);

  /** Links an identifier to an account. The demo binder approves anything: MOCK. */
  async bind(account: Keypair, jurisdiction: Jurisdiction, id: string) {
    if (!this.hasKeys) {
      const func = hostCall(
        this.d.registry,
        'bind',
        this.as(account).spec.funcArgsToScVals('bind', {
          account: account.publicKey(),
          jurisdiction,
          id: this.hashId(id),
        }),
      );
      await sendSponsored(
        this.net,
        keyWallet(account, this.net.server, this.net.passphrase),
        func,
        postTo(`${DEMO}/api/demo/bind`, { identifier: id }),
      );
      return;
    }
    const call = this.as('binder').bind({ account: account.publicKey(), jurisdiction, id: this.hashId(id) });
    await this.send(call, undefined, [account]);
  }

  /**
   * A synthetic invoice in rupees that `seller` may register, signed with the TEST key of the deployment. Without that
   * key the live demo makes one up, with a number and a buyer of its own.
   */
  async testInvoice(
    seller: Keypair,
    total: number,
    number = `TEST-${Date.now()}`,
    buyerGstin?: string,
  ): Promise<string> {
    let sellerGstin = testGstin(),
      document: string;
    if (this.hasKeys) {
      document = testQr(
        {
          sellerGstin,
          buyerGstin: buyerGstin ?? testGstin(),
          number,
          total,
          issued: new Date(Date.now() - 3 * 86_400_000),
        },
        this.keys.testInvoiceKey,
      );
    } else {
      if (buyerGstin) throw new Error('Only the holder of the TEST key can name the buyer. Use Session.withKeys.');
      const r = await fetch(`${DEMO}/api/demo/invoice`, {
        method: 'POST',
        body: JSON.stringify({ country: 'IN', total }),
      });
      if (!r.ok) throw new Error(`the demo service at ${DEMO} gave no invoice: HTTP ${r.status}`);
      ({ document, identifier: sellerGstin } = (await r.json()) as { document: string; identifier: string });
    }
    await this.bind(seller, Jurisdiction.India, sellerGstin);
    return document;
  }

  /**
   * Carries out a proposal whose waiting period is over, and waits until `changed` sees what it did. Anyone may carry
   * it out, so it can also have been the transaction `theirs`.
   */
  async carryOut(
    proposal: number,
    changed: () => Promise<boolean>,
    theirs?: string,
  ): Promise<{ execute_tx: string; executed_at: string }> {
    const { net, keys } = this;
    const execute = async () => {
      const anyone = await net.fund(keys.account('seller'));
      return (await net.submit(anyone, net.callOp(this.as('deployer'), 'execute', { id: proposal }))).hash;
    };
    const execute_tx = theirs ?? (await execute());
    const done = await net.server.pollTransaction(execute_tx, { attempts: 30 });
    if (done.status !== 'SUCCESS') throw new Error(`${execute_tx}: ${done.status}`);
    // The server that answers may be a ledger behind.
    for (let tries = 1; !(await changed()); tries++) {
      if (tries === 15) throw new Error(`the register did not take the change of ${execute_tx}`);
      await sleep(2_000);
    }
    return { execute_tx, executed_at: new Date(done.createdAt * 1000).toISOString() };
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
      await net.submit(
        key,
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          sendMax: String(Math.ceil(Number(text) * 2)),
          destination: key.publicKey(),
          destAsset: asset,
          destAmount: text,
          path: [],
        }),
      );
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
