'use client';
// Network, contract client and the three desks' accounts, shared by all pages.
import {
  Address,
  Asset,
  BASE_FEE,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  rpc,
  scValToNative,
  type xdr,
} from '@stellar/stellar-sdk';
import { type Registry, connect, registryError } from '@pledge/sdk';
import {
  CallError,
  LocalStorageAdapter,
  MemoryStorage,
  type Network,
  Passkeys,
  type Sent,
  type Submit,
  type Wallet,
  askAgain,
  hostCall,
  keyWallet,
  postTo,
  send,
  simulate,
  steady,
} from '@pledge/wallet';
import { type ReactNode, createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { kept, remembers } from './keep';
import { plain } from './plain';
import { post } from './post';
import type { Row } from './records';

export interface SiteConfig {
  network: string;
  passphrase: string;
  registry: string;
  rpc_url: string;
  friendbot: string;
  tokens: { USDC: string; EURC: string };
  usdc_issuer: string;
  id_salt: string;
  mock_oracle: string;
  reflector_fx: string | null;
  smart_account: { wasm_hash: string; webauthn_verifier: string };
  showcase?: {
    free: { key: string; document: string };
    taken: { key: string; document: string };
    factor_a: string;
    factor_b: string;
  };
  /** Contracts built on the registry: the vault, the notes factory and the code of each note. */
  vault?: string;
  notes?: string;
  note_wasm_hash?: string;
  /** EXAMPLE lending apps running one code: `alone` keeps only its own list, `shared` also asks the register. */
  lenders?: { alone: [string, string]; shared: [string, string] };
  /** The payment passport and the cover pool that prices from it. */
  passport?: string;
  cover?: string;
  demo: boolean;
}

const DESKS = ['seller', 'buyer', 'factor'] as const;
export type Desk = (typeof DESKS)[number];

export const isAddress = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);

/** Taken by a financier who said that it pays the seller by bank. The vault and the example apps also pay by themselves, but their code does it in the same transaction. */
export const byBank = (config: SiteConfig, row: Pick<Row, 'external' | 'owner'>) =>
  row.external === 1 && !!row.owner && ![config.vault, ...(config.lenders?.shared ?? [])].includes(row.owner);

interface Session {
  config: SiteConfig;
  net: Network;
  registry: Registry;
  wallets: Partial<Record<Desk, Wallet>>;
  setWallet: (desk: Desk, wallet: Wallet | undefined) => void;
  passkeys: (desk: Desk) => Passkeys;
}

const Context = createContext<{ session?: Session; error?: string }>({});

/** The session once the configuration has loaded. */
export const useSession = () => use(Context);

/** The session, for work that a button starts. The buttons wait for it, so this only fails if one of them did not. */
export function ready(session?: Session): Session {
  if (!session) throw new Error('The network has not answered yet. Try again in a moment.');
  return session;
}

const slot = (registry: string, desk: Desk) => `pledge.${registry.slice(0, 8)}.${desk}`;

/** Where a desk keeps which account belongs to which passkey. */
const stores = new Map<string, LocalStorageAdapter | MemoryStorage>();
function storeOf(registry: string, desk: Desk) {
  const name = slot(registry, desk);
  const store = stores.get(name) ?? (remembers() ? new LocalStorageAdapter(name) : new MemoryStorage());
  stores.set(name, store);
  return store;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<SiteConfig>();
  const [error, setError] = useState<string>();
  const [wallets, setWallets] = useState<Session['wallets']>({});
  const kits = useRef(new Map<Desk, Passkeys>());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let over = false;
    const ask = async () => {
      try {
        const answer = await askAgain(async () => {
          const r = await fetch('/api/config', { signal: AbortSignal.timeout(15_000) });
          if (!r.ok) throw new Error(String(r.status));
          return r.json() as Promise<SiteConfig>;
        });
        if (over) return;
        setConfig(answer);
        setError(undefined);
      } catch {
        if (over) return;
        setError('The service is not answering. This page keeps asking.');
        timer = setTimeout(() => void ask(), 5_000);
      }
    };
    void ask();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, []);

  const base = useMemo(() => {
    if (!config) return undefined;
    const allowHttp = config.rpc_url.startsWith('http://');
    const server = steady(new rpc.Server(config.rpc_url, { allowHttp }));
    return {
      config,
      net: { server, passphrase: config.passphrase },
      registry: connect({
        contractId: config.registry,
        rpcUrl: config.rpc_url,
        networkPassphrase: config.passphrase,
        allowHttp,
        server,
      }),
      passkeys: (desk: Desk) => {
        let kit = kits.current.get(desk);
        if (!kit) {
          kit = new Passkeys({
            rpcUrl: config.rpc_url,
            passphrase: config.passphrase,
            account: config.smart_account,
            relayUrl: `${location.origin}/api/relay`,
            storage: storeOf(config.registry, desk),
          });
          kits.current.set(desk, kit);
        }
        return kit;
      },
    };
  }, [config]);

  const setWallet = useCallback(
    (desk: Desk, wallet: Wallet | undefined) => {
      setWallets((w) => ({ ...w, [desk]: wallet }));
      if (!wallet && config) {
        kept.remove(`${slot(config.registry, desk)}.kind`);
        kept.remove(`${slot(config.registry, desk)}.test`);
      }
    },
    [config],
  );

  // Reopens the accounts that this browser used before.
  useEffect(() => {
    if (!base) return;
    for (const desk of DESKS) {
      const name = slot(base.config.registry, desk);
      const secret = kept.get(`${name}.test`);
      if (secret) {
        try {
          setWallet(desk, keyWallet(Keypair.fromSecret(secret), base.net.server, base.net.passphrase));
        } catch {
          kept.remove(`${name}.test`);
        }
      } else if (kept.get(`${name}.kind`) === 'passkey') {
        base
          .passkeys(desk)
          .open(false)
          .then(
            (w) => w && setWallet(desk, w),
            () => undefined,
          );
      }
    }
  }, [base, setWallet]);

  const session = useMemo(() => (base ? { ...base, wallets, setWallet } : undefined), [base, wallets, setWallet]);
  return <Context value={{ session, error }}>{children}</Context>;
}

// --- Accounts ---

export async function createPasskey(s: Session, desk: Desk): Promise<Wallet> {
  const wallet = await s.passkeys(desk).create(`${desk} desk`);
  kept.set(`${slot(s.config.registry, desk)}.kind`, 'passkey');
  return wallet;
}

export async function openPasskey(s: Session, desk: Desk): Promise<Wallet | undefined> {
  // The browser lists the passkeys of all desks, so this one must know the accounts of the others too.
  const own = storeOf(s.config.registry, desk);
  for (const other of DESKS) {
    for (const made of await storeOf(s.config.registry, other).getAll())
      if (!(await own.get(made.credentialId))) await own.save(made);
  }
  const wallet = await s.passkeys(desk).open(true);
  if (wallet) kept.set(`${slot(s.config.registry, desk)}.kind`, 'passkey');
  return wallet;
}

/**
 * Waits for a transaction. Anything but success stops the visitor here, not at a later step that needs its result. It may still go through
 * for two minutes, so nothing is called missing before that.
 */
async function succeeded({ net }: Session, hash: string, otherwise: string) {
  const { status } = await net.server.pollTransaction(hash, { attempts: 125 });
  if (status !== 'SUCCESS') throw new Error(otherwise);
}

/** A classic account needs a starting balance and a trustline to hold USDC. */
async function prepareClassic(s: Session, { address, signTx }: Wallet) {
  const { net, config } = s;
  const exists = await net.server.getAccount(address).then(
    () => true,
    () => false,
  );
  if (!exists) {
    // The service asks the faucet and tries again; the faucet itself is the fallback.
    const made =
      (await post('/api/demo/account', { account: address }).then(
        () => true,
        () => false,
      )) ||
      (await fetch(`${config.friendbot}?addr=${address}`).then(
        (r) => r.ok,
        () => false,
      ));
    if (!made) throw new Error('The test network did not create the account. Try again in a minute.');
  }
  const asset = new Asset('USDC', config.usdc_issuer);
  if (
    await net.server.getTrustline(address, asset).then(
      () => true,
      () => false,
    )
  )
    return;
  const tx = new TransactionBuilder(await net.server.getAccount(address), {
    fee: String(Number(BASE_FEE) * 10),
    networkPassphrase: net.passphrase,
  })
    .addOperation(Operation.changeTrust({ asset }))
    .setTimeout(120)
    .build();
  const sent = await net.server.sendTransaction(TransactionBuilder.fromXDR(await signTx!(tx.toXDR()), net.passphrase));
  await succeeded(s, sent.hash, 'The test network did not let the account hold USDC. Try again in a minute.');
}

/** The test account that this browser keeps for a desk. Another tab may have opened it after this one had looked. */
export function keptTestKey(s: Session, desk: Desk): Wallet | undefined {
  const secret = kept.get(`${slot(s.config.registry, desk)}.test`);
  return secret ? keyWallet(Keypair.fromSecret(secret), s.net.server, s.net.passphrase) : undefined;
}

/** Whether a desk belongs to a passkey, which may still be opening. */
export const keptPasskey = (s: Session, desk: Desk): boolean =>
  kept.get(`${slot(s.config.registry, desk)}.kind`) === 'passkey';

/** A key that lives only in this browser. With a desk, the browser remembers it for that page. */
export async function createTestKey(s: Session, desk?: Desk): Promise<Wallet> {
  const key = Keypair.random();
  const wallet = keyWallet(key, s.net.server, s.net.passphrase);
  await prepareClassic(s, wallet);
  if (desk) kept.set(`${slot(s.config.registry, desk)}.test`, key.secret());
  return wallet;
}

/** Test USDC from the demo treasury, once for each account. */
export async function giveTestMoney(s: Session, address: string): Promise<void> {
  const { hash } = await post<{ hash?: string }>('/api/demo/fund', { account: address });
  if (hash) await succeeded(s, hash, 'The test USDC did not arrive. Try again in a minute.');
}

export async function connectBrowserWallet(s: Session): Promise<Wallet> {
  // Loaded on demand: most visitors never need these libraries.
  const { browserWallet } = await import('./browser-wallet');
  const wallet = await browserWallet(s.net);
  await prepareClassic(s, wallet);
  return wallet;
}

/** Throws when the network does not answer: an unknown balance is not an empty one. */
export async function balanceOf(s: Session, token: string, address: string): Promise<bigint> {
  try {
    return scValToNative(
      (await simulate(s.net, hostCall(token, 'balance', [Address.fromString(address).toScVal()]))).result!.retval,
    );
  } catch (e) {
    // The token refuses the question for an account that cannot hold it yet.
    if (refusedBy(e)) return 0n;
    throw e;
  }
}

/** Whether an account can be paid in `token`. A `G…` account that does not exist, or never agreed to hold the token, cannot. */
export const canHold = (s: Session, token: string, address: string): Promise<boolean> =>
  simulate(s.net, hostCall(token, 'balance', [Address.fromString(address).toScVal()])).then(
    () => true,
    (e) => {
      if (refusedBy(e)) return false;
      throw e;
    },
  );

// --- Calls ---

export const registryCall = (s: Session, fn: string, args: object) =>
  hostCall(s.config.registry, fn, s.registry.spec.funcArgsToScVals(fn, args));

/** Tells the service about a refusal. The simulation stopped it, so it left no trace on the ledger. */
export function reportRefusal(func: xdr.HostFunction) {
  fetch('/api/blocked', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ func: func.toXdr('base64') }),
  }).catch(() => undefined);
}

export const relay: Submit = postTo('/api/relay');

/** Has `wallet` approve a registry call and waits for the ledger. */
export async function act<T>(
  s: Session,
  wallet: Wallet,
  fn: string,
  args: object,
  submit: Submit = relay,
): Promise<Sent<T>> {
  const func = registryCall(s, fn, args);
  try {
    return await send<T>(s.net, wallet, func, submit);
  } catch (e) {
    if (e instanceof CallError && e.code !== undefined) reportRefusal(func);
    throw e;
  }
}

/** True if a contract said no, and not if nobody answered. */
export const refusedBy = (e: unknown): boolean => (e instanceof CallError ? e.refused : registryError(e) !== undefined);

/** For money that could be sent twice. If no answer came, the reader should look before sending it again. */
export async function onceOnly<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    if (e instanceof CallError || !/^(No answer|The service is not)/.test(plain(e))) throw e;
    throw new Error(
      'We got no reply, and the money may have gone all the same. Look at your balance before you press again.',
      { cause: e },
    );
  }
}

/** Turns anything that was thrown into one sentence for the reader. */
export function explain(e: unknown): string {
  return registryError(e)?.message ?? plain(e);
}

export type { Session };
