import { authorizeEntry } from '@stellar/stellar-sdk';
import type { Network, Wallet } from '@pledge/wallet';
import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit/sdk';
import { HanaModule } from '@creit.tech/stellar-wallets-kit/modules/hana';
import { VarialModule } from '@creit.tech/stellar-wallets-kit/modules/varial';
import { xBullModule } from '@creit.tech/stellar-wallets-kit/modules/xbull';

let ready = false;

/** Opens the wallet picker. Offers wallets that can sign contract approvals. */
export async function browserWallet(net: Network): Promise<Wallet> {
  if (!ready) {
    StellarWalletsKit.init({ modules: [new VarialModule(), new xBullModule(), new HanaModule()] });
    StellarWalletsKit.setNetwork(net.passphrase as never);
    ready = true;
  }
  const { address } = await StellarWalletsKit.authModal();
  const options = { address, networkPassphrase: net.passphrase };
  return {
    address,
    kind: 'extension',
    signTx: async (tx) => (await StellarWalletsKit.signTransaction(tx, options)).signedTxXdr,
    approve: async (entry) =>
      authorizeEntry(
        entry,
        async (preimage) => {
          const { signedAuthEntry } = await StellarWalletsKit.signAuthEntry(preimage.toXdr('base64'), options);
          return Buffer.from(signedAuthEntry, 'base64');
        },
        (await net.server.getHealth()).latestLedger + 120,
        net.passphrase,
      ),
  };
}
