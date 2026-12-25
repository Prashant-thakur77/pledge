// Withdrawal through the public test anchor: SEP-10 or SEP-45 sign-in, then
// SEP-24. TEST ANCHOR: no real money leaves.
import {
  Address,
  WebAuth,
  encodeMuxedAccount,
  encodeMuxedAccountToAddress,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { tokenMeaning } from '@pledge/sdk';
import { type Network, type Sent, type Submit, type Wallet, send, signerOf } from '@pledge/wallet';

export const ANCHOR = 'testanchor.stellar.org';
const BASE = `https://${ANCHOR}`;
/** Published in the anchor's stellar.toml. */
const SIGNING_KEY = 'GCHLHDBOKG2JWMJQBTLSL5XG6NO7ESXI2TAQKZXCXWXB5WI2X6W233PR';
const AUTH_CONTRACT = 'CD3LA6RKF5D2FN2R2L57MWXLBRSEWWENE74YBEFZSSGNJRJGICFGQXMX';

export interface AnchorTransaction {
  id: string;
  status: string;
  amount_in?: string;
  amount_out?: string;
  withdraw_anchor_account?: string;
  withdraw_memo?: string;
  withdraw_memo_type?: string;
  message?: string;
  more_info_url?: string;
}

/** Where a withdrawal stands: 0 not begun, 1 the form, 2 waiting for the USDC, 3 at work, 4 paid out. */
export const stageOf = (t?: { status: string }) =>
  !t
    ? 0
    : t.status === 'incomplete'
      ? 1
      : t.status === 'pending_user_transfer_start'
        ? 2
        : t.status === 'completed'
          ? 4
          : 3;

/** Why a withdrawal will never be paid out, if it ended that way. SEP-24 lists these states. */
export const endedBadly = (t?: { status: string }): string | undefined =>
  ({
    error: 'The test anchor stopped this withdrawal.',
    expired: 'This withdrawal took too long, so the test anchor closed it.',
    refunded: 'The test anchor sent the USDC back.',
    no_market: 'The test anchor cannot change this amount at the moment.',
    too_small: 'The amount is too small for the test anchor.',
    too_large: 'The amount is too large for the test anchor.',
  })[t?.status ?? ''];

async function json<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(`The test anchor answered: ${body.error ?? response.status}`);
  return body;
}
const post = (path: string, body: object, token?: string) =>
  fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });

/** Proves to the anchor that the visitor controls the account. */
export async function signIn(net: Network, wallet: Wallet): Promise<string> {
  const account = `account=${wallet.address}&home_domain=${ANCHOR}`;
  if (wallet.address.startsWith('C')) {
    const challenge = await json<{ authorization_entries: string }>(await fetch(`${BASE}/sep45/auth?${account}`));
    const entries = xdr.decodeArray(xdr.SorobanAuthorizationEntry, challenge.authorization_entries, 'base64');
    entries.forEach((e) => checkEntry(e, wallet.address));
    const signed = await Promise.all(entries.map((e) => (signerOf(e) === wallet.address ? wallet.approve(e) : e)));
    const answer = await post('/sep45/auth', {
      authorization_entries: xdr.encodeArray(xdr.SorobanAuthorizationEntry, signed, 'base64'),
    });
    return (await json<{ token: string }>(answer)).token;
  }
  if (!wallet.signTx) throw new Error('This wallet cannot sign in to the test anchor.');
  const { transaction } = await json<{ transaction: string }>(await fetch(`${BASE}/auth?${account}`));
  // Throws unless this is a harmless challenge that the anchor itself signed.
  WebAuth.readChallengeTx(transaction, SIGNING_KEY, net.passphrase, ANCHOR, ANCHOR);
  return (await json<{ token: string }>(await post('/auth', { transaction: await wallet.signTx(transaction) }))).token;
}

/** Refuses to sign anything but a sign-in for this account. */
function checkEntry({ rootInvocation }: xdr.SorobanAuthorizationEntry, account: string) {
  const { function: f, subInvocations } = rootInvocation;
  const call = f.type === 'sorobanAuthorizedFunctionTypeContractFn' ? f.contractFn : undefined;
  const args = call?.args[0] && (scValToNative(call.args[0]) as Record<string, string>);
  const fine =
    call &&
    subInvocations.length === 0 &&
    String(call.functionName) === 'web_auth_verify' &&
    Address.fromScAddress(call.contractAddress).toString() === AUTH_CONTRACT &&
    args?.account === account &&
    args.home_domain === ANCHOR &&
    args.web_auth_domain === ANCHOR;
  if (!fine) throw new Error('The test anchor sent an unexpected sign-in request.');
}

/** Starts a withdrawal. The visitor finishes it in the anchor's own window. */
export async function startWithdrawal(token: string, account: string, amount: string) {
  return json<{ url: string; id: string }>(
    await post('/sep24/transactions/withdraw/interactive', { asset_code: 'USDC', account, amount, lang: 'en' }, token),
  );
}

export async function withdrawal(token: string, id: string): Promise<AnchorTransaction> {
  const r = await fetch(`${BASE}/sep24/transaction?id=${id}`, { headers: { authorization: `Bearer ${token}` } });
  return (await json<{ transaction: AnchorTransaction }>(r)).transaction;
}

/** Sends the USDC that the anchor is waiting for. */
export async function payAnchor(
  net: Network,
  usdc: string,
  wallet: Wallet,
  t: AnchorTransaction,
  submit: Submit,
): Promise<Sent<unknown>> {
  if (!t.withdraw_anchor_account || !t.amount_in) throw new Error('The test anchor is not ready for the payment yet.');
  const to = t.withdraw_anchor_account;
  // Without its memo the anchor could not tell whose money this is, and the contract call can carry only a number.
  if (t.withdraw_memo && !(t.withdraw_memo_type === 'id' && to.startsWith('G')))
    throw new Error('The test anchor asks for a kind of memo that this page cannot send. Nothing was sent.');
  // The anchor recognises the payment by a number inside a muxed address.
  const destination = t.withdraw_memo ? encodeMuxedAccountToAddress(encodeMuxedAccount(to, t.withdraw_memo)) : to;
  const [whole, part = ''] = t.amount_in.split('.');
  const units = BigInt(whole! + part.slice(0, 7).padEnd(7, '0'));
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(usdc).toScAddress(),
      functionName: 'transfer',
      args: [
        Address.fromString(wallet.address).toScVal(),
        Address.fromString(destination).toScVal(),
        nativeToScVal(units, { type: 'i128' }),
      ],
    }),
  );
  return send(net, wallet, func, submit, {
    [usdc]: (code) => {
      const message = tokenMeaning(code);
      return message ? { message } : undefined;
    },
  });
}
