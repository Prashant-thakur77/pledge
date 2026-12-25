// The payment passport and the cover pool, contracts/passport and contracts/cover,
// on the live register. A buyer pays one invoice by its due date and the passport
// records it; paper that nobody confirmed adds nothing to that history; the history
// lowers the price of cover on the buyer's next invoice; the pool refuses to risk
// more than a tenth of its money on one buyer; the next invoice goes unpaid, and
// while it is late the pool sells nothing more on that buyer; the holder claims,
// the pool takes the invoice over in the register, and the buyer's late payment
// reaches the pool. From then on cover on that buyer costs more.
// Usage: node eval/cover_check.ts [local|testnet]
import { randomBytes } from 'node:crypto';
import { Address, Keypair, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { type Evidence, Level, explorerLink, utf8 } from '@pledge/sdk';
import { testGstin } from '../scripts/lib/invoices.ts';
import { coverRules, market, plain } from '../scripts/lib/market.ts';
import { call, networkArg, sleep, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC, usdc } from '../scripts/lib/session.ts';

const s = new Session(networkArg());
const { net, d } = s;
const token = d.tokens.USDC;
const steps: { step: string; outcome: string; hash?: string; link?: string }[] = [];
const costs: Record<string, { instructions: number; fee_xlm: number; tx: string }> = {};
function log(step: string, outcome: string, hash?: string) {
  steps.push({
    step,
    outcome,
    ...(hash && { hash }),
    ...(hash && net.name === 'testnet' && { link: explorerLink('tx', hash) }),
  });
  console.log(`${outcome.padEnd(20)} ${step}  ${hash ?? '(not sent)'}`);
}
const address = (a: string) => Address.fromString(a).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });
const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));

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
  const error = await net.simulate(signer.publicKey(), op).then(
    () => 'accepted',
    (e: Error) => e.message,
  );
  if (!error.includes(`Error(Contract, #${code})`))
    throw new Error(`expected contract error ${code}, got ${error.slice(0, 200)}`);
  return code;
}

// --- Contracts: deployed once per network, then reused ---

const { passport, cover } = await market(s, ['passport', 'cover']);
const rules = coverRules;
console.log(`passport ${passport}\ncover ${cover}`);

// --- People ---

// Enough that a tenth of the pool covers the second invoice of this run and not the third.
const underwriter = await s.fund(Keypair.random(), 100n * USDC);
const factor = await s.fund(Keypair.random(), 40n * USDC);
const payer = await s.fund(Keypair.random(), 20n * USDC);
const anyone = await net.fundedKey();
const seller = await s.fund(Keypair.random());
const me = seller.publicKey();
const desk = s.as(seller);
// One buyer for every invoice of this run, so that its history builds up.
const buyerGstin = testGstin();
const buyerRef = s.hashId(buyerGstin);

const now = () => BigInt(Math.floor(Date.now() / 1000));
async function take(evidence: Evidence, due: bigint, min_level: number) {
  const key = (await s.send(desk.register({ seller: me, evidence, due }))).value;
  const advance = (await desk.quote_max_advance({ key, token })).result.unwrap();
  await s.send(
    desk.ask({ seller: me, key, ask: { token, min_advance: 1n, expires: now() + 86_400n, financier: null } }),
  );
  const pledged = await s.send(s.as(factor).pledge({ factor: factor.publicKey(), key, advance, token, min_level }));
  return { key, advance, hash: pledged.hash };
}
async function financed(name: string, rupees: number, due: bigint) {
  const document = await s.testInvoice(seller, rupees, `${name}-${Date.now()}`, buyerGstin);
  return take({ tag: 'IndiaQr', values: [utf8(document)] }, due, Level.GovSigned);
}
const balance = (who: string) => net.balance(token, who, reader);
const theBuyer = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Buyer'), bytes(buyerRef)]);
const history = async () => {
  const h = await view(passport, 'history', theBuyer);
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k, Number(v)])) as Record<string, number>;
};
const observe = async (name: string, key: Uint8Array) => run(name, anyone, call(passport, 'observe', bytes(key)));
const pay = async (key: Uint8Array) => {
  const { owed, paid } = (await desk.record({ key })).result!;
  return {
    amount: owed - paid,
    sent: await s.send(s.as(payer).pay({ payer: payer.publicKey(), key, amount: owed - paid, token })),
  };
};

// --- 1. Underwriters fund the pool ---

const deposit = 100n * USDC;
const least = async (fn: 'preview_deposit' | 'preview_redeem', n: bigint) =>
  i128((BigInt(await view(cover, fn, i128(n))) * 99n) / 100n);
const deposited = await run(
  'cover.deposit',
  underwriter,
  call(
    cover,
    'deposit',
    address(underwriter.publicKey()),
    i128(deposit),
    address(underwriter.publicKey()),
    await least('preview_deposit', deposit),
  ),
);
log(`An underwriter puts ${usdc(deposit)} USDC into the cover pool`, 'DEPOSITED', deposited.hash);
const shares = BigInt(deposited.value);

// --- 2. The buyer pays one invoice by its due date ---

const historyBefore = await history();
const first = await financed('PAID', 400, now() + 30n * 86_400n);
log(`A financier takes the buyer's first invoice for ${usdc(first.advance)} USDC`, 'PLEDGED', first.hash);
const firstPaid = await pay(first.key);
log(`The buyer pays ${usdc(firstPaid.amount)} USDC, 30 days before the due date`, 'PAID', firstPaid.sent.hash);
const seenPaid = await observe('passport.observe (paid by the due date)', first.key);
log('Anyone shows the passport the paid invoice; it records "paid by the due date"', 'OBSERVED', seenPaid.hash);
const historyAfterFirst = await history();
if (historyAfterFirst.paid_by_due !== (historyBefore.paid_by_due ?? 0) + 1)
  throw new Error('the passport did not count the payment');

// Paper that names the same buyer, with nobody's signature under it. The passport's error 3 is NotProven.
const paper = await take(
  {
    tag: 'Unverified',
    values: [
      {
        commitment: randomBytes(32),
        buyer_ref: Buffer.from(buyerRef),
        face: 100n,
        currency: 'USD',
      },
    ],
  },
  now() + 30n * 86_400n,
  Level.Unverified,
);
await pay(paper.key);
await refusedWith(anyone, call(passport, 'observe', bytes(paper.key)), 3);
log('The seller invents an invoice to the same buyer, has it financed and paid, and shows the passport', 'NotProven');
if ((await history()).paid_by_due !== historyAfterFirst.paid_by_due)
  throw new Error('invented paper changed the history');

// --- 3. Cover on the next invoice, priced from that history ---

const DUE_IN = 240n;
const second = await financed('COVERED', 900, now() + DUE_IN);
log(
  `The same financier takes the buyer's next invoice, due in ${DUE_IN} seconds, for ${usdc(second.advance)} USDC`,
  'PLEDGED',
  second.hash,
);
const quote = (await view(cover, 'quote', bytes(second.key))) as { covered: bigint; premium: bigint; rate_bps: number };
const buy = call(cover, 'buy', address(factor.publicKey()), bytes(second.key), i128(quote.premium));
const buySim = await net.simulate(factor.publicKey(), buy);
const bought = await run('cover.buy', factor, buy);
log(
  `The financier buys cover on ${usdc(quote.covered)} USDC for ${usdc(quote.premium)} USDC: ${Number(quote.rate_bps) / 100}%, ` +
    `${(rules.base_rate_bps - Number(quote.rate_bps)) / 100} points under a new buyer's rate`,
  'COVERED',
  bought.hash,
);

// The pool's error 9 is AlreadyCovered.
const twice = await net.submitRefused(factor, buy, buySim, await refusedWith(factor, buy, 9));
log('The financier tries to buy cover on the same invoice again', 'AlreadyCovered', twice.hash);

// The pool's error 20 is PartyLimit.
const third = await financed('LARGE', 1_900, now() + 30n * 86_400n);
const large = (await view(cover, 'quote', bytes(third.key))) as { covered: bigint; premium: bigint };
const partyLimit = await refusedWith(
  factor,
  call(cover, 'buy', address(factor.publicKey()), bytes(third.key), i128(large.premium)),
  20,
).then(
  () => true,
  () => false,
);
// A pool that holds much more than this run put in has room for the invoice.
if (partyLimit)
  log(
    `The financier asks for ${usdc(large.covered)} USDC of cover on a third invoice to the same buyer: with the second, more than ${rules.max_party_bps / 100}% of the pool`,
    'PartyLimit',
  );

// The pool's error 13 is TooEarly. The refusal comes from the contract in simulation;
// a claim that cannot succeed yet has no footprint to send it with.
const claim = call(cover, 'claim', address(factor.publicKey()), bytes(second.key));
await refusedWith(factor, claim, 13);
log('The financier tries to claim before the due date and the wait have passed', 'TooEarly');

// The pool's error 15 is NotEnoughFree. The same call for one share unit succeeds
// in simulation, which gives the refused call its footprint.
if (BigInt(await view(cover, 'max_redeem', address(underwriter.publicKey()))) < shares) {
  const small = call(
    cover,
    'redeem',
    i128(1n),
    address(underwriter.publicKey()),
    address(underwriter.publicKey()),
    i128(0n),
  );
  const smallSim = await net.simulate(underwriter.publicKey(), small);
  const all = call(
    cover,
    'redeem',
    i128(shares),
    address(underwriter.publicKey()),
    address(underwriter.publicKey()),
    i128(0n),
  );
  const tooMuch = await net.submitRefused(underwriter, all, smallSim, await refusedWith(underwriter, all, 15));
  log(
    'The underwriter tries to take out everything, including the money set aside for the cover',
    'NotEnoughFree',
    tooMuch.hash,
  );
}

// --- 4. The invoice goes unpaid; the holder claims ---

const claimable = (await desk.record({ key: second.key })).result!.due + BigInt(rules.wait) + 10n;
while (now() < claimable) await sleep(5_000);
const seenLate = await observe('passport.observe (overdue)', second.key);
log('Anyone shows the passport the unpaid invoice after its due date; it records "overdue"', 'OBSERVED', seenLate.hash);
// The pool's error 24 is BuyerLate.
await refusedWith(factor, call(cover, 'buy', address(factor.publicKey()), bytes(third.key), i128(large.premium)), 24);
log(
  "The financier asks for cover on the buyer's third invoice, due in a month, while the second is unpaid",
  'BuyerLate',
);
const factorBefore = await balance(factor.publicKey());
const claimed = await run('cover.claim', factor, claim);
const payout = BigInt(claimed.value);
if ((await balance(factor.publicKey())) !== factorBefore + payout) throw new Error('the payout did not arrive');
if ((await desk.owner_of({ key: second.key })).result !== cover) throw new Error('the pool does not hold the invoice');
log(
  `The financier claims: the pool pays ${usdc(payout)} USDC and takes the invoice over in the register`,
  'CLAIMED',
  claimed.hash,
);

// --- 5. The buyer pays late; the money reaches the pool ---

const poolBefore = await balance(cover);
const latePaid = await pay(second.key);
if ((await balance(cover)) !== poolBefore + latePaid.amount) throw new Error('the late payment did not reach the pool');
log(
  `The buyer pays the ${usdc(latePaid.amount)} USDC late; the register sends it to the pool`,
  'PAID',
  latePaid.sent.hash,
);
const seenLatePaid = await observe('passport.observe (paid late)', second.key);
log('Anyone shows the passport the late payment; it records "paid late"', 'OBSERVED', seenLatePaid.hash);
const historyAfter = await history();

const exposed: bigint = await view(cover, 'exposure', theBuyer);
if (exposed !== payout)
  throw new Error(`the buyer should count for ${payout} until the pool is paid back, not ${exposed}`);
const recovered = await run('cover.end', anyone, call(cover, 'end', bytes(second.key)));
if ((await view(cover, 'exposure', theBuyer)) !== 0n) throw new Error('the paid claim still counts against the buyer');
log(
  'Anyone tells the pool it was paid back; the claim no longer counts against the buyer and the seller',
  'RECOVERED',
  recovered.hash,
);

const dearer = (await view(cover, 'quote', bytes(third.key))) as { rate_bps: number };
if (Number(dearer.rate_bps) !== Number(quote.rate_bps) + rules.late_charge_bps)
  throw new Error(`the late payment should add ${rules.late_charge_bps} to the rate, which is now ${dearer.rate_bps}`);

const redeemable: bigint = await view(cover, 'max_redeem', address(underwriter.publicKey()));
const redeemed = await run(
  'cover.redeem',
  underwriter,
  call(
    cover,
    'redeem',
    i128(redeemable),
    address(underwriter.publicKey()),
    address(underwriter.publicKey()),
    await least('preview_redeem', redeemable),
  ),
);
const back = BigInt(redeemed.value);
log(`The underwriter takes out ${usdc(back)} USDC for the ${usdc(deposit)} put in`, 'REDEEMED', redeemed.hash);

// Calls that pay a new contract's first rent cost far more than the rest; say which ones did in this run.
function rentNote(): string {
  const all = Object.entries(costs);
  const f = (x: number) => String(Number(x.toPrecision(2)));
  const range = (list: typeof all) => {
    const fees = list.map(([, c]) => c.fee_xlm);
    return `${f(Math.min(...fees))} to ${f(Math.max(...fees))} XLM`;
  };
  const rent = all.filter(([, c]) => c.fee_xlm >= 1),
    rest = all.filter(([, c]) => c.fee_xlm < 1);
  if (!rent.length)
    return `The contracts already existed, so no call paid a new contract's first rent. The calls charged ${range(rest)}.`;
  return (
    `The first call that touches a new contract pays its first rent, which is why ${rent
      .map(([n]) => n)
      .join(', ')
      .replace(/, ([^,]*)$/, ' and $1')} ` + `charged ${range(rent)}. The other calls charged ${range(rest)}.`
  );
}

writeResult(net.name === 'testnet' ? 'cover' : 'cover_local', {
  network: net.name,
  registry: d.registry,
  contracts: { passport, cover },
  rules: plain(rules),
  buyer_ref: Buffer.from(buyerRef).toString('hex'),
  history: { before: historyBefore, after_first_payment: historyAfterFirst, after: historyAfter },
  cover: {
    advance_units: second.advance.toString(),
    covered_usdc: usdc(quote.covered),
    premium_usdc: usdc(quote.premium),
    rate_bps: Number(quote.rate_bps),
    new_buyer_rate_bps: rules.base_rate_bps,
    rate_after_late_bps: Number(dearer.rate_bps),
    paid_out_usdc: usdc(payout),
    recovered_usdc: usdc(latePaid.amount),
  },
  underwriter: { deposit_usdc: usdc(deposit), redeemed_usdc: usdc(back) },
  steps,
  costs,
  caveats: [
    `The testnet pool sells cover until ${rules.closing} seconds before the due date, waits ${rules.wait} seconds after it before a claim, and gives the holder ${rules.claim_window / 86_400} day to make it. A real pool would close weeks before, wait about 30 days, and leave well over 30 days, since a dispute can last that long.`,
    `The buyer's history here comes from invoices this run created. Anyone may pay an invoice, so a company can build a buyer's record with signed invoices of its own. It can finance one from a second account and claim when its buyer does not pay. That costs the pool at most ${rules.max_party_bps / 100}% of its money or ${usdc(rules.max_party)} USDC in all, whichever is less, because an unpaid claim counts against the company for good.`,
    'Every invoice is signed with a TEST key, and the passport counts them as such.',
    rentNote(),
  ],
});
