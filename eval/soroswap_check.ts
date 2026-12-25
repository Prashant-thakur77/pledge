// Notes traded on Soroswap, and an invoice paid in MOCK local money, on the
// live register and the Soroswap contracts on testnet.
//
// market: a financier turns an invoice into notes, opens a note/USDC pool on
// Soroswap, a second wallet buys notes through the router, the buyer pays the
// invoice through the register, and both holders redeem.
// local: a buyer holding MOCK rupee tokens pays a financed invoice through
// contracts/local-pay, which swaps on Soroswap for exactly the USDC owed and
// pays the register in the same transaction.
//
// Usage: node eval/soroswap_check.ts testnet [market|local]
import {
  Address,
  Asset,
  Keypair,
  Operation,
  SorobanDataBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { Level, explorerLink, toHex, utf8 } from '@pledge/sdk';
import { loadDeployment, saveDeployment } from '../scripts/lib/deployment.ts';
import { call, networkArg, wasm, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC, usdc } from '../scripts/lib/session.ts';

/** The Soroswap testnet contracts, from https://github.com/soroswap/core/blob/main/public/testnet.contracts.json */
const SOROSWAP = {
  router: 'CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD',
  factory: 'CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY',
};
/** MOCK rupee token. Not money: we issue it and set its rate with our own pool. */
const LOCAL_CODE = 'INRTMOCK';
const DAY = 86_400;

const network = networkArg('testnet');
if (network !== 'testnet') {
  console.error('Soroswap runs on testnet, not on a local network. Run: node eval/soroswap_check.ts testnet');
  process.exit(1);
}
const part = process.argv[3] ?? 'both';
if (!['both', 'market', 'local'].includes(part)) throw new Error(`unknown part: ${part}`);

const s = new Session(network);
const { net, d } = s;
const token = d.tokens.USDC;
const reader = (await net.fundedKey()).publicKey();

// --- Calls and records ---

type Step = {
  step: string;
  outcome: string;
  hash: string;
  ledger: number;
  fee_stroops: number;
  instructions: number;
  link: string;
};
/** Ledger, fee and declared instructions of a sent transaction, read back from the network. */
async function facts(hash: string) {
  for (let attempt = 0; ; attempt++) {
    const tx = await net.server.getTransaction(hash);
    if (tx.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) {
      const env = tx.envelopeXdr;
      const ext = env.type === 'envelopeTypeTx' ? env.v1.tx.ext : undefined;
      return {
        ledger: tx.ledger,
        fee_stroops: Number(tx.resultXdr.feeCharged),
        instructions: ext && 'sorobanData' in ext ? ext.sorobanData.resources.instructions : 0,
      };
    }
    if (attempt === 10) throw new Error(`transaction not found: ${hash}`);
    await new Promise((r) => setTimeout(r, 1500));
  }
}
function journal() {
  const steps: Step[] = [];
  return {
    steps,
    async log(step: string, outcome: string, hash: string) {
      steps.push({ step, outcome, hash, ...(await facts(hash)), link: explorerLink('tx', hash) });
      console.log(`${outcome.padEnd(16)} ${step}  ${hash}`);
    },
  };
}
const address = (a: string) => Address.fromString(a).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });
const u64 = (n: number) => nativeToScVal(BigInt(n), { type: 'u64' });
const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));
const path = (...ids: string[]) => xdr.ScVal.scvVec(ids.map(address));
/** The integers of a returned tuple or vector. */
const ints = (v: unknown) => (v as (bigint | number)[]).map((x) => BigInt(x)) as [bigint, bigint, bigint];
const deadline = () => Math.floor(Date.now() / 1000) + 600;

async function run(signer: Keypair, op: xdr.Operation) {
  const done = await net.submit(signer, op);
  return { value: done.returnValue ? scValToNative(done.returnValue) : undefined, hash: done.hash };
}
/**
 * `run` for a call that opens a pair. The factory numbers its pairs, so when
 * somebody else opens one first the simulated footprint is out of date.
 */
async function openPair(signer: Keypair, op: () => xdr.Operation, tries = 6): ReturnType<typeof run> {
  try {
    return await run(signer, op());
  } catch (e) {
    if (tries <= 1 || !String((e as Error).message).startsWith('FAILED')) throw e;
    return openPair(signer, op, tries - 1);
  }
}
const view = async (id: string, fn: string, ...args: xdr.ScVal[]) =>
  scValToNative((await net.simulate(reader, call(id, fn, ...args))).result!.retval);
const balance = (tokenId: string, who: string) => net.balance(tokenId, who, reader);
/** Fails unless simulation stops at the contract's own error `code`. */
async function refusedWith(signer: Keypair, op: xdr.Operation, code: number) {
  const error = await net.simulate(signer.publicKey(), op).then(
    () => 'accepted',
    (e: Error) => e.message,
  );
  if (!error.includes(`Error(Contract, #${code})`))
    throw new Error(`expected contract error ${code}, got ${error.slice(0, 300)}`);
  return code;
}
/** A successful simulation whose footprint also covers what `extra` reads. */
function widen(similar: rpc.Api.SimulateTransactionSuccessResponse, extra: rpc.Api.SimulateTransactionSuccessResponse) {
  const builder = new SorobanDataBuilder(similar.transactionData.build());
  const seen = new Set([...builder.getReadOnly(), ...builder.getReadWrite()].map((k) => k.toXDR('base64')));
  const more = extra.transactionData.getReadOnly().filter((k) => !seen.has(k.toXDR('base64')));
  return { ...similar, transactionData: builder.setReadOnly([...builder.getReadOnly(), ...more]) };
}

// What this run buys of testnet USDC, with XLM, on the testnet exchange.
let bought = 0n;
async function fund(key: Keypair, amount = 0n) {
  const before = (await s.usdcBalance(key.publicKey())) ?? 0n;
  await s.fund(key, amount);
  const after = (await s.usdcBalance(key.publicKey())) ?? 0n;
  if (after > before) bought += after - before;
  return key;
}
/** Sends a throwaway account's USDC back to one of ours once the run is over. */
async function sweep(from: Keypair, to: Keypair) {
  const held = (await s.usdcBalance(from.publicKey())) ?? 0n;
  if (held <= 0n) return 0n;
  await net.submit(
    from,
    Operation.payment({
      asset: new Asset('USDC', d.usdc_issuer),
      amount: (Number(held) / 1e7).toFixed(7),
      destination: to.publicKey(),
    }),
  );
  return held;
}

// --- Soroswap responds ---

const factoryOfRouter: string = await view(SOROSWAP.router, 'get_factory');
if (factoryOfRouter !== SOROSWAP.factory) throw new Error(`the router names another factory: ${factoryOfRouter}`);
const soroswap = {
  ...SOROSWAP,
  pairs_at_start: Number(await view(SOROSWAP.factory, 'all_pairs_length')),
  protocol_fees_enabled: Boolean(await view(SOROSWAP.factory, 'fees_enabled')),
};
console.log(`Soroswap router ${SOROSWAP.router}, factory with ${soroswap.pairs_at_start} pairs`);

/** Reserves of the pair for `a` and `b`, in that order. */
async function reserves(pair: string, a: string): Promise<[bigint, bigint]> {
  const [r0, r1] = (await view(pair, 'get_reserves')) as [bigint, bigint];
  return (await view(pair, 'token_0')) === a ? [r0, r1] : [r1, r0];
}

// --- Invoices ---

const desk = (seller: Keypair) => s.as(seller);
/** Registers an invoice and offers it to `financier` alone, or to nobody. */
async function invoice(seller: Keypair, rupees: number, due: number, financier?: Keypair) {
  const document = await s.testInvoice(seller, rupees, `SWAP-${Date.now()}`);
  const evidence = { tag: 'IndiaQr' as const, values: [utf8(document)] as const };
  const key = (await s.send(desk(seller).register({ seller: seller.publicKey(), evidence, due: BigInt(due) }))).value;
  // An offer open to anyone was once taken by another account within seconds.
  if (financier) {
    await s.send(
      desk(seller).ask({
        seller: seller.publicKey(),
        key,
        ask: { token, min_advance: 1n, expires: BigInt(due), financier: financier.publicKey() },
      }),
    );
  }
  return key;
}
async function pledge(financier: Keypair, seller: Keypair, key: Uint8Array) {
  const advance = (await desk(seller).quote_max_advance({ key, token })).result.unwrap();
  const done = await s.send(
    s.as(financier).pledge({ factor: financier.publicKey(), key, advance, token, min_level: Level.GovSigned }),
  );
  return { advance, hash: done.hash };
}
const owedOn = async (seller: Keypair, key: Uint8Array) => {
  const r = (await desk(seller).record({ key })).result!;
  return { owed: r.owed as bigint, paid: r.paid as bigint, status: r.status as unknown };
};
const pct = (x: number) => Number((x * 100).toFixed(3));

// --- 1. A note/USDC market on Soroswap ---

async function market() {
  const j = journal();
  bought = 0n;
  if (!d.notes) throw new Error('No notes factory in the deployment. Run eval/notes_vault_check.ts first.');
  const factorA = await s.fund(s.keys.account('factorA'));
  const buyer = s.keys.account('buyer');
  const seller = await s.fund(Keypair.random());
  const investor = Keypair.random();

  const RUPEES = 1350;
  const due = Math.floor(Date.now() / 1000) + 90 * DAY;
  const key = await invoice(seller, RUPEES, due, factorA);
  const advanceQuote = (await desk(seller).quote_max_advance({ key, token })).result.unwrap();
  // Financier A needs the advance and the USDC side of the pool.
  await fund(factorA, advanceQuote + 13n * USDC);
  const { advance, hash: pledgedHash } = await pledge(factorA, seller, key);
  await j.log(
    `Financier A finances an invoice of ${RUPEES} rupees and pays the seller ${usdc(advance)} USDC`,
    'PLEDGED',
    pledgedHash,
  );

  const issued = await run(factorA, call(d.notes, 'issue', address(factorA.publicKey()), bytes(key)));
  const note: string = issued.value;
  const supply: bigint = await view(note, 'balance', address(factorA.publicKey()));
  await j.log(
    `Financier A turns it into ${usdc(supply)} notes; the note contract now owns the invoice`,
    'ISSUED',
    issued.hash,
  );

  // Seed the pool with 80% of the notes at 0.96 USDC each. The price is our choice.
  const SEED_PRICE_BPS = 9_600n;
  const poolNotes = (supply * 8n) / 10n;
  const poolUsdc = (poolNotes * SEED_PRICE_BPS) / 10_000n;
  const added = await openPair(factorA, () =>
    call(
      SOROSWAP.router,
      'add_liquidity',
      address(note),
      address(token),
      i128(poolNotes),
      i128(poolUsdc),
      i128(poolNotes),
      i128(poolUsdc),
      address(factorA.publicKey()),
      u64(deadline()),
    ),
  );
  const [addedNotes, addedUsdc, liquidity] = ints(added.value);
  const pair: string = await view(SOROSWAP.factory, 'get_pair', address(note), address(token));
  await j.log(
    `Financier A opens a note/USDC pair on Soroswap with ${usdc(addedNotes)} notes and ${usdc(addedUsdc)} USDC`,
    'POOL OPENED',
    added.hash,
  );
  const [rNoteBefore, rUsdcBefore] = await reserves(pair, note);
  const midBefore = Number(rUsdcBefore) / Number(rNoteBefore);

  // A larger buy, quoted only, shows how thin the pool is.
  const half = rNoteBefore / 2n;
  const [halfCost] = ints(await view(SOROSWAP.router, 'router_get_amounts_in', i128(half), path(token, note)));

  // The second wallet buys 0.2 notes, under 2% of the pool.
  const wanted = 2_000_000n;
  const [quoted] = ints(await view(SOROSWAP.router, 'router_get_amounts_in', i128(wanted), path(token, note)));
  await fund(investor, USDC);
  const maxIn = (quoted * 101n) / 100n;
  const swapped = await run(
    investor,
    call(
      SOROSWAP.router,
      'swap_tokens_for_exact_tokens',
      i128(wanted),
      i128(maxIn),
      path(token, note),
      address(investor.publicKey()),
      u64(deadline()),
    ),
  );
  const [paidIn, gotNotes] = ints(swapped.value);
  if ((await view(note, 'balance', address(investor.publicKey()))) !== gotNotes)
    throw new Error('the notes did not arrive');
  const tradeTime = ((await net.server.getTransaction(swapped.hash)) as rpc.Api.GetSuccessfulTransactionResponse)
    .createdAt;
  const price = Number(paidIn) / Number(gotNotes);
  await j.log(
    `A second wallet buys ${usdc(gotNotes)} notes through the Soroswap router for ${(Number(paidIn) / 1e7).toFixed(7)} USDC`,
    'BOUGHT',
    swapped.hash,
  );
  const [rNoteAfter, rUsdcAfter] = await reserves(pair, note);
  const midAfter = Number(rUsdcAfter) / Number(rNoteAfter);

  // Financier A takes the pool out before the invoice is paid.
  const lp: bigint = await view(pair, 'balance', address(factorA.publicKey()));
  const lpSupply: bigint = await view(pair, 'total_supply');
  const expectNotes = (rNoteAfter * lp) / lpSupply;
  const expectUsdc = (rUsdcAfter * lp) / lpSupply;
  const removed = await run(
    factorA,
    call(
      SOROSWAP.router,
      'remove_liquidity',
      address(note),
      address(token),
      i128(lp),
      i128((expectNotes * 99n) / 100n),
      i128((expectUsdc * 99n) / 100n),
      address(factorA.publicKey()),
      u64(deadline()),
    ),
  );
  const [outNotes, outUsdc] = ints(removed.value);
  await j.log(
    `Financier A withdraws the pool: ${usdc(outNotes)} notes and ${usdc(outUsdc)} USDC`,
    'POOL CLOSED',
    removed.hash,
  );

  const { owed } = await owedOn(seller, key);
  await fund(buyer, owed);
  const paid = await s.send(s.as(buyer).pay({ payer: buyer.publicKey(), key, amount: owed, token }));
  if ((await balance(token, note)) !== owed) throw new Error('the payment did not reach the note');
  await j.log(`The buyer pays ${usdc(owed)} USDC through the register, which sends it to the note`, 'PAID', paid.hash);

  const payouts: Record<string, { notes: string; paid_usdc: string; tx: string }> = {};
  for (const [name, who] of [
    ['The second wallet', investor],
    ['Financier A', factorA],
  ] as const) {
    const held: bigint = await view(note, 'balance', address(who.publicKey()));
    const r = await run(who, call(note, 'redeem', address(who.publicKey()), i128(held)));
    payouts[name] = {
      notes: (Number(held) / 1e7).toFixed(7),
      paid_usdc: (Number(BigInt(r.value)) / 1e7).toFixed(7),
      tx: r.hash,
    };
    await j.log(
      `${name} redeems ${(Number(held) / 1e7).toFixed(7)} notes for ${(Number(BigInt(r.value)) / 1e7).toFixed(7)} USDC`,
      'REDEEMED',
      r.hash,
    );
  }
  const [cashLeft, notesLeft, status] = (await view(note, 'backing')) as [bigint, bigint, unknown];
  const pairNotes: bigint = await view(note, 'balance', address(pair));

  const returned = (await sweep(seller, factorA)) + (await sweep(investor, factorA));
  const days = (due - Number(tradeTime)) / DAY;
  const yieldAt = (p: number) => pct(((1 / p - 1) * 365) / days);
  writeResult('note_market', {
    network: net.name,
    registry: d.registry,
    soroswap,
    contracts: { notes: d.notes, note, pair, usdc: token },
    invoice: {
      key: toHex(key),
      rupees: RUPEES,
      owed_usdc: usdc(owed),
      advance_usdc: usdc(advance),
      due: new Date(due * 1000).toISOString(),
      days_to_due_at_trade: Number(days.toFixed(2)),
    },
    notes_issued: usdc(supply),
    pool_seed: {
      by: 'Financier A',
      notes: usdc(addedNotes),
      usdc: usdc(addedUsdc),
      lp_tokens: liquidity.toString(),
      price_usdc_per_note: Number(SEED_PRICE_BPS) / 10_000,
      price_set_by: 'us, when seeding the pool',
    },
    trade: {
      notes_bought: (Number(gotNotes) / 1e7).toFixed(7),
      usdc_paid: (Number(paidIn) / 1e7).toFixed(7),
      max_in_signed_usdc: (Number(maxIn) / 1e7).toFixed(7),
      price_usdc_per_note: Number(price.toFixed(7)),
      pool_price_before: Number(midBefore.toFixed(7)),
      pool_price_after: Number(midAfter.toFixed(7)),
      paid_above_pool_price_pct: pct(price / midBefore - 1),
      discount_to_face_pct: pct(1 - price),
      implied_simple_annual_yield_pct: yieldAt(price),
      implied_simple_annual_yield_at_pool_price_pct: yieldAt(midBefore),
      formula: 'yield = (1 / price - 1) * 365 / days to due. One note repays 1 USDC if the buyer pays in full.',
    },
    quote_for_half_the_pool: {
      notes: (Number(half) / 1e7).toFixed(7),
      usdc: (Number(halfCost) / 1e7).toFixed(7),
      price_usdc_per_note: Number((Number(halfCost) / Number(half)).toFixed(7)),
      note: 'Quoted by the router, not traded.',
    },
    pool_withdrawn: { notes: (Number(outNotes) / 1e7).toFixed(7), usdc: (Number(outUsdc) / 1e7).toFixed(7) },
    payouts,
    note_after: {
      status,
      cash_units: cashLeft.toString(),
      notes_outstanding_units: notesLeft.toString(),
      notes_locked_in_pair_units: pairNotes.toString(),
    },
    usdc_bought_for_run: usdc(bought),
    usdc_returned_from_throwaway_accounts: usdc(returned),
    steps: j.steps,
    caveats: [
      `The pool was opened and seeded by us. Its starting price of ${Number(SEED_PRICE_BPS) / 10_000} USDC per note is our choice, not a market price.`,
      'Only one outside wallet traded, and it is ours too. The trade price is set by our own liquidity, not by independent buyers and sellers.',
      'The pool is thin. Buying half of it would cost the price shown under quote_for_half_the_pool, far above face value.',
      'The price paid includes the Soroswap fee of 0.3% and the price impact of the trade.',
      'The buyer paid minutes after the trade, not on the due date. The yield is what the trade price implies over the days to due, not a return anyone earned over that time.',
      'Financier A withdrew the pool before the buyer paid. A pool left open after payment would sell notes below their redemption value to anyone who noticed.',
      'Soroswap keeps a minimum of liquidity in every pair for ever, so a few units of notes stay in the pair and are never redeemed. notes_locked_in_pair_units says how many.',
      "The invoice is signed with a TEST key and its rupees convert to USDC at the register's testnet rate.",
      'Throwaway accounts (the seller and the second wallet) send their USDC back to Financier A at the end; usdc_returned_from_throwaway_accounts says how much.',
      'instructions is what each transaction declared from simulation, not a separate measurement.',
      'Receivable notes would probably be securities if sold to the public. This runs on testnet only.',
    ],
  });
}

// --- 2. Paying an invoice in MOCK local money ---

async function local() {
  const j = journal();
  bought = 0n;
  const deployer = await net.fund(s.keys.account('deployer'));
  // A new issuer each run, so the pair starts empty: Soroswap keeps a little
  // liquidity in a pair for ever, and that remainder would fix the next price.
  const issuer = await net.fund(Keypair.random());
  const asset = new Asset(LOCAL_CODE, issuer.publicKey());
  const localToken = await net.assetContract(issuer, asset);
  const localPay =
    (s.hasKeys && d.local_pay) ||
    (await net.deploy(deployer, wasm('pledge_local_pay'), [address(d.registry), address(SOROSWAP.router)]));
  if (s.hasKeys) {
    saveDeployment({ ...loadDeployment(net.name), soroswap: SOROSWAP, local_pay: localPay });
  }
  console.log(`local-pay ${localPay}\n${LOCAL_CODE} ${localToken}`);
  /** Gives `to` some MOCK rupee tokens, opening a trustline first if needed. */
  const issue = async (to: Keypair, amount: bigint) => {
    try {
      await net.server.getTrustline(to.publicKey(), asset);
    } catch {
      await net.submit(to, Operation.changeTrust({ asset }));
    }
    await net.submit(
      issuer,
      Operation.payment({ asset, amount: (Number(amount) / 1e7).toFixed(7), destination: to.publicKey() }),
    );
  };

  // The pool's provider is Financier B; the payer is a buyer in India holding only MOCK rupee tokens.
  const factorB = await s.fund(s.keys.account('factorB'));
  const seller = await s.fund(Keypair.random());
  const payer = await net.fund(Keypair.random());
  const RUPEES = 90;
  const due = Math.floor(Date.now() / 1000) + 30 * DAY;
  const key = await invoice(seller, RUPEES, due, factorB);
  const unfinanced = await invoice(seller, RUPEES, due);
  const advanceQuote = (await desk(seller).quote_max_advance({ key, token })).result.unwrap();

  // Seed the pool at the register's own rupee rate, read from this invoice.
  const { hash: pledgedHash, advance } = await (async () => {
    await fund(factorB, advanceQuote + 16n * USDC);
    return pledge(factorB, seller, key);
  })();
  await j.log(
    `Financier B finances an invoice of ${RUPEES} rupees and pays the seller ${usdc(advance)} USDC`,
    'PLEDGED',
    pledgedHash,
  );
  const { owed } = await owedOn(seller, key);
  const rupeesPerUsdc = RUPEES / (Number(owed) / 1e7);
  const POOL_USDC = 15n * USDC;
  const poolLocal = BigInt(Math.round(Number(POOL_USDC) * rupeesPerUsdc));
  await issue(factorB, poolLocal);
  await issue(payer, 150n * USDC);
  const added = await openPair(factorB, () =>
    call(
      SOROSWAP.router,
      'add_liquidity',
      address(localToken),
      address(token),
      i128(poolLocal),
      i128(POOL_USDC),
      i128(poolLocal),
      i128(POOL_USDC),
      address(factorB.publicKey()),
      u64(deadline()),
    ),
  );
  const pair: string = await view(SOROSWAP.factory, 'get_pair', address(localToken), address(token));
  await j.log(
    `Financier B opens a Soroswap pair of ${LOCAL_CODE} and USDC with ${usdc(poolLocal)} ${LOCAL_CODE} and ${usdc(POOL_USDC)} USDC`,
    'POOL OPENED',
    added.hash,
  );

  const route = path(localToken, token);
  const quote = BigInt(await view(localPay, 'quote', bytes(key), route));
  const snapshot = async () => ({
    payer_local: await balance(localToken, payer.publicKey()),
    owner_usdc: await balance(token, factorB.publicKey()),
    pool: await reserves(pair, localToken),
    status: (await owedOn(seller, key)).status,
  });
  const same = (a: object, b: object) =>
    JSON.stringify(a, (_, v) => (typeof v === 'bigint' ? v.toString() : v)) ===
    JSON.stringify(b, (_, v) => (typeof v === 'bigint' ? v.toString() : v));

  const maxIn = (quote * 101n) / 100n;
  const payOp = (k: Uint8Array, max: bigint) =>
    call(localPay, 'pay_local', address(payer.publicKey()), bytes(k), route, i128(max), u64(deadline()));
  const goodSim = await net.simulate(payer.publicKey(), payOp(key, maxIn));

  // Refusal 1: the payer allows one unit less than the swap needs. Error 4 is MaxInExceeded.
  const before1 = await snapshot();
  const tight = payOp(key, quote - 1n);
  const refused1 = await net.submitRefused(payer, tight, goodSim, await refusedWith(payer, tight, 4));
  const after1 = await snapshot();
  if (!same(before1, after1)) throw new Error('a refused payment moved money');
  await j.log(
    `The payer allows ${(Number(quote - 1n) / 1e7).toFixed(7)} ${LOCAL_CODE}, one smallest unit less than the swap needs`,
    'MaxInExceeded',
    refused1.hash,
  );

  // Refusal 2: an invoice nobody financed. The register's error 17 is NothingOwed.
  const before2 = await snapshot();
  const stray = payOp(unfinanced, maxIn);
  const recordSim = await net.simulate(reader, call(d.registry, 'record', bytes(unfinanced)));
  const refused2 = await net.submitRefused(
    payer,
    stray,
    widen(goodSim, recordSim),
    await refusedWith(payer, stray, 17),
  );
  const after2 = await snapshot();
  if (!same(before2, after2)) throw new Error('a refused payment moved money');
  await j.log(
    'The payer tries to pay an invoice that nobody financed; the register refuses',
    'NothingOwed',
    refused2.hash,
  );

  // The payment.
  const ownerBefore = await balance(token, factorB.publicKey());
  const payerBefore = await balance(localToken, payer.publicKey());
  const [rLocalBefore, rUsdcBefore] = await reserves(pair, localToken);
  const done = await run(payer, payOp(key, maxIn));
  const [spent, paid] = ints(done.value);
  const ownerGot = (await balance(token, factorB.publicKey())) - ownerBefore;
  const payerGave = payerBefore - (await balance(localToken, payer.publicKey()));
  if (paid !== owed || ownerGot !== owed) throw new Error('the owner did not receive what was owed');
  if (payerGave !== spent) throw new Error('the payer gave more than the swap took');
  const { status } = await owedOn(seller, key);
  await j.log(
    `The payer spends ${(Number(spent) / 1e7).toFixed(7)} ${LOCAL_CODE}; in the same transaction Financier B receives ${usdc(owed)} USDC`,
    'PAID',
    done.hash,
  );
  const leftover = [await balance(localToken, localPay), await balance(token, localPay)];

  // Financier B takes the pool out again.
  const lp: bigint = await view(pair, 'balance', address(factorB.publicKey()));
  const lpSupply: bigint = await view(pair, 'total_supply');
  const [rLocalNow, rUsdcNow] = await reserves(pair, localToken);
  const removed = await run(
    factorB,
    call(
      SOROSWAP.router,
      'remove_liquidity',
      address(localToken),
      address(token),
      i128(lp),
      i128((((rLocalNow * lp) / lpSupply) * 99n) / 100n),
      i128((((rUsdcNow * lp) / lpSupply) * 99n) / 100n),
      address(factorB.publicKey()),
      u64(deadline()),
    ),
  );
  const [outLocal, outUsdc] = ints(removed.value);
  await j.log(
    `Financier B withdraws the pool: ${usdc(outLocal)} ${LOCAL_CODE} and ${usdc(outUsdc)} USDC`,
    'POOL CLOSED',
    removed.hash,
  );
  const returned = await sweep(seller, factorB);

  const mid = Number(rLocalBefore) / Number(rUsdcBefore);
  const effective = Number(spent) / Number(paid);
  writeResult('local_pay', {
    network: net.name,
    registry: d.registry,
    soroswap,
    contracts: {
      local_pay: localPay,
      local_token: localToken,
      local_token_issuer: issuer.publicKey(),
      pair,
      usdc: token,
    },
    local_token: {
      code: LOCAL_CODE,
      mock: true,
      what: 'MOCK rupee token issued by us on testnet. Not money, not backed, not redeemable.',
    },
    invoice: {
      key: toHex(key),
      rupees: RUPEES,
      owed_usdc: usdc(owed),
      advance_usdc: usdc(advance),
      register_rupees_per_usdc: Number(rupeesPerUsdc.toFixed(4)),
    },
    unfinanced_invoice: toHex(unfinanced),
    pool_seed: {
      by: 'Financier B',
      usdc: usdc(POOL_USDC),
      local: usdc(poolLocal),
      local_per_usdc: Number(rupeesPerUsdc.toFixed(4)),
      rate_set_by: "us, at the register's own rupee rate",
    },
    payment: {
      quote_local: (Number(quote) / 1e7).toFixed(7),
      max_in_signed_local: (Number(maxIn) / 1e7).toFixed(7),
      spent_local: (Number(spent) / 1e7).toFixed(7),
      returned_to_payer_local: (Number(maxIn - spent) / 1e7).toFixed(7),
      paid_usdc: usdc(paid),
      owner_received_usdc: usdc(ownerGot),
      invoice_status_after: status,
      pool_local_per_usdc_before: Number(mid.toFixed(4)),
      effective_local_per_usdc: Number(effective.toFixed(4)),
      paid_above_pool_rate_pct: pct(effective / mid - 1),
      left_in_local_pay_units: leftover.map(String),
    },
    pool_withdrawn: { local: usdc(outLocal), usdc: usdc(outUsdc) },
    refusals: [
      {
        what: 'max_in one unit below the quote',
        code: 4,
        name: 'MaxInExceeded',
        by: 'local-pay',
        hash: refused1.hash,
        balances_unchanged: true,
      },
      {
        what: 'an invoice nobody financed',
        code: 17,
        name: 'NothingOwed',
        by: 'the register',
        hash: refused2.hash,
        balances_unchanged: true,
      },
    ],
    refusals_moved_money: 0,
    usdc_bought_for_run: usdc(bought),
    usdc_returned_from_throwaway_accounts: usdc(returned),
    steps: j.steps,
    caveats: [
      `${LOCAL_CODE} is a MOCK token that we issue on testnet. It is not a rupee, not backed and not redeemable.`,
      "The exchange rate comes from a Soroswap pool that we seeded ourselves, at the register's own testnet rupee rate. It is not a market rate.",
      'The payer pays above that rate: the Soroswap fee of 0.3% plus the price impact of taking USDC out of a small pool.',
      "A thin pool can be moved by anyone with a few test tokens. max_in is the payer's only protection: the payment fails if the swap would cost more.",
      "The invoice is signed with a TEST key and its rupees convert to USDC at the register's testnet rate.",
      'The unfinanced invoice is registered but never offered. In an earlier attempt an invoice offered to anyone was financed by an account that is not ours within seconds, so the refusal could not be shown on it.',
      'The throwaway seller sends its USDC back to Financier B at the end; usdc_returned_from_throwaway_accounts says how much.',
      'instructions is what each transaction declared from simulation, not a separate measurement. Simulation stops at a refusal, so the two refused transactions declare the resources of the successful payment.',
    ],
  });
}

if (part !== 'local') await market();
if (part !== 'market') await local();
