// What a buyer pays must be paid once, whatever happens to the answers.
import { CallError, type Submit, type Wallet } from '@pledge/wallet';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Payments } from '../src/lib/payment';
import type { Session } from '../src/lib/session';

/** A ledger with one invoice of 10, and the ways an answer can come back. */
const ledger = vi.hoisted(() => ({
  paid: 0n,
  events: [] as { type: string; tx: string; data: { payer: string; amount: string; total_paid: string } }[],
  /** Approvals that went through. The ledger takes each one once. */
  used: new Set<string>(),
  signed: 0,
  /** What happens to the next call on its way. */
  next: 'fine' as 'fine' | 'answer lost' | 'never left' | 'turned away' | 'refused',
}));
const OWED = 10n;

const relay = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/session', () => ({
  relay,
  refusedBy: (e: unknown) => e instanceof CallError && !!e.refused,
  // As the wallet package does it: sign, hand it over, and read the answer.
  act: async (_s: Session, wallet: Wallet, _fn: string, args: { amount: bigint }, submit: Submit) => {
    const answer = await submit({ func: String(args.amount), auth: [`${wallet.address} ${++ledger.signed}`] });
    if (!answer.success) throw new CallError(answer.error!, undefined, answer.refused);
    return { hash: answer.hash, value: args.amount };
  },
}));

const pay = (by: string, units: bigint, approval: string) => {
  if (ledger.used.has(approval)) return { success: false, refused: true, earlier: true, error: 'used before' };
  ledger.used.add(approval);
  ledger.paid += units;
  const tx = `tx${ledger.events.length + 1}`;
  ledger.events.push({ type: 'paid', tx, data: { payer: by, amount: `${units}`, total_paid: `${ledger.paid}` } });
  return { success: true, hash: tx };
};

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(ledger, { paid: 0n, events: [], used: new Set(), signed: 0, next: 'fine' });
  relay.mockReset().mockImplementation(async ({ func, auth: [approval] }: { func: string; auth: [string] }) => {
    const how = ledger.next;
    ledger.next = 'fine';
    if (how === 'never left') throw new Error('offline');
    if (how === 'turned away') return { success: false, unsent: true, error: 'Too many requests.' };
    if (how === 'refused') return { success: false, refused: true, error: 'No.' };
    const answer = pay('ME', BigInt(func), approval);
    if (how === 'answer lost') throw new Error('offline');
    return answer;
  });
  vi.stubGlobal('fetch', async () => Response.json({ events: ledger.events }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const payments = () =>
  new Payments(
    { registry: { record: async () => ({ result: { paid: ledger.paid, owed: OWED } }) } } as unknown as Session,
    { address: 'ME' } as Wallet,
    '07'.repeat(32),
  );
/** Presses the button and lets every wait pass. */
const press = async (at: Payments, units: bigint) => {
  const done = at.pay(units, 'T', 'USDC').then(
    (paid) => paid,
    (e: Error) => e.message,
  );
  await vi.advanceTimersByTimeAsync(20_000);
  return done;
};

it('pays, and knows which payment closes the invoice', async () => {
  const mine = payments();
  expect(await press(mine, 4n)).toMatchObject({ hash: 'tx1', closed: false, before: 0n });
  expect(await press(mine, 6n)).toMatchObject({ hash: 'tx2', closed: true, before: 4n });
});

it('a second press after a lost answer finds the payment and sends nothing', async () => {
  const mine = payments();
  ledger.next = 'answer lost';
  expect(await press(mine, 4n)).toBe('offline');
  const found = await press(mine, 4n);
  expect(found).toMatchObject({ hash: 'tx1', closed: false, before: 0n });
  expect((found as { text: string }).text).toMatch(
    /^Your last payment had gone through: .* Nothing more was sent now\.$/,
  );
  expect([ledger.paid, relay.mock.calls.length]).toEqual([4n, 1]);
  // That is settled, so the next one is a new payment.
  expect(await press(mine, 4n)).toMatchObject({ hash: 'tx2', before: 4n });
});

it('another amount is not paid while the first one may still go through', async () => {
  const mine = payments();
  ledger.next = 'never left';
  expect(await press(mine, 4n)).toBe('offline');
  expect(await press(mine, 5n)).toMatch(/^Your last payment may still go through\. Nothing new was sent\./);
  expect(ledger.paid).toBe(0n);
  await vi.advanceTimersByTimeAsync(130_000);
  expect(await press(mine, 5n)).toMatchObject({ hash: 'tx1', before: 0n });
  expect(ledger.paid).toBe(5n);
});

it('the same amount goes out with the approval signed before, so it cannot count twice', async () => {
  const mine = payments();
  ledger.next = 'never left';
  expect(await press(mine, 4n)).toBe('offline');
  expect(await press(mine, 4n)).toMatchObject({ text: expect.stringMatching(/^Paid /), hash: 'tx1' });
  expect([ledger.paid, ledger.signed]).toEqual([4n, 1]);
  const [first, second] = relay.mock.calls;
  expect(second).toEqual(first);
});

it("does not take somebody else's payment for its own", async () => {
  const mine = payments();
  ledger.next = 'never left';
  expect(await press(mine, 4n)).toBe('offline');
  pay('OTHER', 3n, 'theirs');
  expect(await press(mine, 4n)).toMatchObject({ hash: 'tx2' });
  expect(ledger.paid).toBe(7n);
});

it.each(['turned away', 'refused'] as const)('a payment that was %s is over, and the next one is new', async (how) => {
  const mine = payments();
  ledger.next = how;
  expect(await press(mine, 4n)).toMatch(/^(Too many requests|No)\.$/);
  expect(await press(mine, 5n)).toMatchObject({ hash: 'tx1' });
  expect([ledger.paid, ledger.signed]).toEqual([5n, 2]);
});
