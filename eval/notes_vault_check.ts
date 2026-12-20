// Receivable notes and the invoice vault, contracts/notes and contracts/vault,
// on the live register. A depositor funds the vault, anyone triggers financing,
// and the buyer's payment reaches the depositor. A financier splits an invoice
// into notes, sells part, and both holders are repaid pro rata.
// Usage: node eval/notes_vault_check.ts [local|testnet]
import { Address, Keypair, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { Level, explorerLink, toHex, utf8 } from '@pledge/sdk';
import { loadDeployment, saveDeployment } from '../scripts/lib/deployment.ts';
import { call, networkArg, wasm, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC, usdc } from '../scripts/lib/session.ts';

const s = new Session(networkArg());
const { net, d } = s;
const token = d.tokens.USDC;
const steps: { step: string; outcome: string; hash: string; link?: string }[] = [];
const costs: Record<string, { instructions: number; fee_xlm: number; tx: string }> = {};
function log(step: string, outcome: string, hash: string) {
  steps.push({ step, outcome, hash, ...(net.name === 'testnet' && { link: explorerLink('tx', hash) }) });
  console.log(`${outcome.padEnd(20)} ${step}  ${hash}`);
}
const address = (a: string) => Address.fromString(a).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });
const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));
const u32 = (n: number) => xdr.ScVal.scvU32(n);
const field = (key: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val });

type Done = Awaited<ReturnType<typeof net.submit>>;
function record(name: string, done: Done) {
  const env = done.envelopeXdr;
  const ext = env.type === 'envelopeTypeTx' ? env.v1.tx.ext : undefined;
  costs[name] = {
    instructions: ext && 'sorobanData' in ext ? ext.sorobanData.resources.instructions : 0,
    fee_xlm: Number(done.resultXdr.feeCharged) / 1e7,
    tx: done.hash,
  };
}
/** Sends a contract call, records its cost, and returns its value. */
async function run(name: string, signer: Keypair, op: xdr.Operation) {
  const done = await net.submit(signer, op);
  record(name, done);
  return { value: done.returnValue ? scValToNative(done.returnValue) : undefined, hash: done.hash };
}
const reader = (await net.fundedKey()).publicKey();
const view = async (id: string, fn: string, ...args: xdr.ScVal[]) =>
  scValToNative((await net.simulate(reader, call(id, fn, ...args))).result!.retval);
/** The simulated refusal must be the contract's own error `code`. */
async function refusedWith(signer: Keypair, op: xdr.Operation, code: number) {
  const error = await net.simulate(signer.publicKey(), op).then(() => 'accepted', (e: Error) => e.message);
  if (!error.includes(`Error(Contract, #${code})`)) throw new Error(`expected contract error ${code}, got ${error.slice(0, 200)}`);
  return code;
}

// --- Contracts: deployed once per network, then reused ---

const deployer = await net.fund(s.keys.account('deployer'));
const known = s.hasKeys ? d : undefined;
let noteWasmHash = known?.note_wasm_hash;
let notes = known?.notes;
if (!notes) {
  noteWasmHash = (await net.upload(deployer, wasm('pledge_note'))).toString('hex');
  notes = await net.deploy(deployer, wasm('pledge_notes'), [
    address(d.registry), xdr.ScVal.scvBytes(Buffer.from(noteWasmHash, 'hex')),
  ]);
}
const policy = {
  min_level: Level.GovSigned, max_advance_bps: 8_000, max_seller_bps: 2_500, max_term_days: 120,
  // Every invoice on this deployment is signed with a TEST key.
  allow_test_keys: true,
};
const vault = known?.vault ?? await net.deploy(deployer, wasm('pledge_vault'), [xdr.ScVal.scvMap([
  field('allow_test_keys', xdr.ScVal.scvBool(policy.allow_test_keys)),
  field('asset', address(token)),
  field('max_advance_bps', u32(policy.max_advance_bps)),
  field('max_seller_bps', u32(policy.max_seller_bps)),
  field('max_term_days', u32(policy.max_term_days)),
  field('min_level', u32(policy.min_level)),
  field('registry', address(d.registry)),
])]);
if (s.hasKeys && !(known?.notes && known.vault)) {
  saveDeployment({ ...loadDeployment(net.name), notes, note_wasm_hash: noteWasmHash, vault });
}
console.log(`notes ${notes}\nvault ${vault}`);

// --- People ---

const depositor = await s.fund(s.keys.account('factorB'), 20n * USDC);
const factorA = await s.fund(s.keys.account('factorA'), 20n * USDC);
const buyer = await s.fund(s.keys.account('buyer'), 20n * USDC);
const holder = await s.fund(Keypair.random());
const anyone = await net.fundedKey();
const seller = await s.fund(Keypair.random());
const me = seller.publicKey();
const desk = s.as(seller);

const expires = BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400);
async function invoice(number: string, rupees: number) {
  const document = await s.testInvoice(seller, rupees, `${number}-${Date.now()}`);
  const evidence = { tag: 'IndiaQr' as const, values: [utf8(document)] as const };
  return (await s.send(desk.register({ seller: me, evidence, due: expires }))).value;
}
const offer = (key: Uint8Array, min_advance: bigint, financier: string | null) =>
  s.send(desk.ask({ seller: me, key, ask: { token, min_advance, expires, financier } }));
const balance = (who: string) => net.balance(token, who, reader);
const feeds: unknown = (await desk.config()).result.feeds;
const rupeeFeed = (feeds instanceof Map ? feeds
  : new Map(Array.isArray(feeds) ? feeds : Object.entries(feeds as object))).get('INR') as { mock: boolean } | undefined;

// --- 1. The vault ---

const ONE_SHARE = 10n ** BigInt(await view(vault, 'decimals'));
const snapshot = async () => {
  const total: bigint = await view(vault, 'total_assets');
  const price: bigint = await view(vault, 'convert_to_assets', i128(ONE_SHARE));
  return { total_assets_units: total.toString(), total_assets_usdc: usdc(total), usdc_per_share: (Number(price) / 1e7).toFixed(7) };
};
const vaultBefore = await snapshot();
const deposit = 20n * USDC;
const deposited = await run('vault.deposit', depositor, call(vault, 'deposit',
  address(depositor.publicKey()), i128(deposit), address(depositor.publicKey())));
const shares = BigInt(deposited.value);
log(`A depositor puts ${usdc(deposit)} USDC into the vault`, 'DEPOSITED', deposited.hash);
const afterDeposit = await snapshot();

// About 4.4 USDC owed, so the advance stays under the 25% seller limit of 20 USDC.
const forVault = await invoice('VAULT', 400);
const advance = (await desk.quote_max_advance({ key: forVault, token })).result.unwrap();
await offer(forVault, advance, vault);
const finance = call(vault, 'finance', bytes(forVault));
const financeSim = await net.simulate(anyone.publicKey(), finance);
const sellerBefore = await balance(me);
const financed = await run('vault.finance', anyone, finance);
if (await balance(me) !== sellerBefore + advance) throw new Error('the seller was not paid the advance');
if ((await desk.owner_of({ key: forVault })).result !== vault) throw new Error('the vault does not own the invoice');
log(`A stranger, not the depositor, has the vault finance the invoice; the seller gets ${usdc(advance)} USDC`, 'FINANCED', financed.hash);
const afterFinance = await snapshot();

// The vault's error 4 is NotOpen.
const again = await net.submitRefused(anyone, finance, financeSim, await refusedWith(anyone, finance, 4));
log('Anyone asks the vault to finance the same invoice again', 'NotOpen', again.hash);

const { owed: vaultOwed } = (await desk.record({ key: forVault })).result!;
const repaid = await s.send(s.as(buyer).pay({ payer: buyer.publicKey(), key: forVault, amount: vaultOwed, token }));
costs['register.pay (to the vault)'] = { instructions: repaid.instructions, fee_xlm: repaid.fee / 1e7, tx: repaid.hash };
log(`The buyer pays ${usdc(vaultOwed)} USDC through the register, which sends it to the vault`, 'PAID', repaid.hash);
const afterPayment = await snapshot();
const settled = await run('vault.settle', anyone, call(vault, 'settle', bytes(forVault)));
log('Anyone settles the paid position', 'SETTLED', settled.hash);

const depositorBefore = await balance(depositor.publicKey());
const redeemable: bigint = await view(vault, 'max_redeem', address(depositor.publicKey()));
const redeemed = await run('vault.redeem', depositor, call(vault, 'redeem',
  i128(redeemable), address(depositor.publicKey()), address(depositor.publicKey())));
const back = BigInt(redeemed.value);
if (await balance(depositor.publicKey()) !== depositorBefore + back) throw new Error('the redemption did not arrive');
log(`The depositor redeems ${redeemable} share units for ${usdc(back)} USDC`, 'REDEEMED', redeemed.hash);
const vaultAfter = await snapshot();

// --- 2. Notes ---

const forNotes = await invoice('NOTES', 900);
const advanceA = (await desk.quote_max_advance({ key: forNotes, token })).result.unwrap();
await offer(forNotes, 1n, null);
const pledged = await s.send(s.as(factorA).pledge({
  factor: factorA.publicKey(), key: forNotes, advance: advanceA, token, min_level: Level.GovSigned,
}));
log(`Factor A takes a second invoice for ${usdc(advanceA)} USDC`, 'PLEDGED', pledged.hash);

const issue = call(notes, 'issue', address(factorA.publicKey()), bytes(forNotes));
const issueSim = await net.simulate(factorA.publicKey(), issue);
const issued = await run('notes.issue', factorA, issue);
const note: string = issued.value;
if ((await desk.owner_of({ key: forNotes })).result !== note) throw new Error('the note does not own the invoice');
const supply: bigint = await view(note, 'balance', address(factorA.publicKey()));
log(`Factor A turns the invoice into ${usdc(supply)} notes; the note now owns it`, 'ISSUED', issued.hash);

// The factory's error 4 is AlreadyIssued.
const twice = await net.submitRefused(factorA, issue, issueSim, await refusedWith(factorA, issue, 4));
log('Factor A asks for a second note on the same invoice', 'AlreadyIssued', twice.hash);

const sold = supply * 4n / 10n;
const moved = await run('note.transfer', factorA, call(note, 'transfer',
  address(factorA.publicKey()), address(holder.publicKey()), i128(sold)));
log(`Factor A sells ${usdc(sold)} notes (40%) to a second holder`, 'TRANSFERRED', moved.hash);

const { owed: notesOwed } = (await desk.record({ key: forNotes })).result!;
const paidNote = await s.send(s.as(buyer).pay({ payer: buyer.publicKey(), key: forNotes, amount: notesOwed, token }));
costs['register.pay (to a note)'] = { instructions: paidNote.instructions, fee_xlm: paidNote.fee / 1e7, tx: paidNote.hash };
if (await balance(note) !== notesOwed) throw new Error('the payment did not reach the note');
log(`The buyer pays ${usdc(notesOwed)} USDC through the register, which sends it to the note`, 'PAID', paidNote.hash);

const payouts: Record<string, { notes: string; paid_usdc: string; tx: string }> = {};
for (const [name, who, amount] of [['The second holder', holder, sold], ['Factor A', factorA, supply - sold]] as const) {
  const r = await run(`note.redeem (${name.toLowerCase()})`, who, call(note, 'redeem', address(who.publicKey()), i128(amount)));
  payouts[name] = { notes: usdc(amount), paid_usdc: usdc(BigInt(r.value)), tx: r.hash };
  log(`${name} redeems ${usdc(amount)} notes for ${usdc(BigInt(r.value))} USDC`, 'REDEEMED', r.hash);
}
const [, , status] = await view(note, 'backing') as [bigint, bigint, unknown];


// Calls that pay a new contract's first rent cost far more than the rest; say which ones did in this run.
function rentNote(): string {
  const all = Object.entries(costs);
  const range = (list: typeof all) => {
    const fees = list.map(([, c]) => c.fee_xlm);
    const f = (x: number) => String(Number(x.toPrecision(2)));
    return `${f(Math.min(...fees))} to ${f(Math.max(...fees))} XLM`;
  };
  const rent = all.filter(([, c]) => c.fee_xlm >= 1), rest = all.filter(([, c]) => c.fee_xlm < 1);
  if (!rent.length) return `The contracts already existed, so no call paid a new contract's first rent. The calls charged ${range(rest)}.`;
  return `The first call that touches a new contract extends its code and instance for 30 days and pays that rent, which is why ${rent.map(([n]) => n).join(', ').replace(/, ([^,]*)$/, ' and $1')} `
    + `charged ${range(rent)}. The other calls charged ${range(rest)}.`;
}

writeResult(net.name === 'testnet' ? 'notes_vault' : 'notes_vault_local', {
  network: net.name,
  registry: d.registry,
  contracts: { notes, note_wasm_hash: noteWasmHash, vault, note },
  vault_policy: { ...policy, asset: token },
  invoices: { vault: toHex(forVault), notes: toHex(forNotes) },
  vault: {
    deposit_usdc: usdc(deposit), shares_minted: shares.toString(), advance_usdc: usdc(advance),
    owed_usdc: usdc(vaultOwed), redeemed_shares: redeemable.toString(), redeemed_usdc: usdc(back),
    before: vaultBefore, after_deposit: afterDeposit, after_finance: afterFinance,
    after_payment: afterPayment, after_redeem: vaultAfter,
  },
  notes: { supply: usdc(supply), owed_usdc: usdc(notesOwed), payouts, note_status_after: status },
  refusals_moved_money: 0,
  steps,
  costs,
  caveats: [
    'Every invoice here is signed with a TEST key, not a government key, so the vault policy sets allow_test_keys to true.',
    'Amounts are kept to 20 USDC or less of testnet USDC.',
    rentNote(),
    'Once the depositor redeems everything the vault is empty, and its share price then reflects only rounding dust and the virtual offset that guards the first deposit.',
    `Testnet only. Rupees convert to USDC at the register's feed${rupeeFeed?.mock ? ', a MOCK rate set by hand' : ''}.`,
  ],
});
