import { Level } from '@pledge/sdk';
import { describe, expect, it } from 'vitest';
import { type Application, type Facts, decide } from '../src/decide.ts';
import { memo } from '../src/memo.ts';
import { Budget } from '../src/underwrite.ts';

const application: Application = { name: 'Steel parts', seller: 'G', document: 'a.b.c', advance: 7 };
const rules = { minLevel: Level.GovSigned, minDays: 7, maxLateShare: 0.25 };
const good: Facts = {
  sellerMatches: true,
  maxAdvance: 7.97,
  dueInDays: 60,
  check: { registered: true, free: true, status: 'Registered', level: 3, currency: 'INR', exposure_bucket: '0' },
};
const check = (change: Partial<NonNullable<Facts['check']>>): Facts => ({
  ...good,
  check: { ...good.check!, ...change },
});

describe('credit rules', () => {
  it('accept an invoice that passes every question', () => {
    expect(decide(application, good, rules).accept).toBe(true);
  });
  it('say in which currency they know the debts of the seller', () => {
    const said = (exposure_bucket: string) => decide(application, check({ exposure_bucket }), rules).reasons.join(' ');
    expect(said('0')).toContain('no unproven debts in INR');
    expect(said('10000-20000')).toContain('unproven debts of 10000-20000 INR.');
  });
  it.each<[string, Facts, RegExp]>([
    ['a document the contract refused', { documentRefused: 'bad signature' }, /bad signature/],
    ["someone else's document", { sellerMatches: false }, /not linked/],
    ['a check that was not paid', { sellerMatches: true, unpaid: 'budget used up' }, /budget used up/],
    [
      'anything while the ledger is silent',
      { ...good, unread: 'no answer' },
      /did not answer, so nothing was decided: no answer/,
    ],
    ['an unknown invoice', check({ registered: false, free: false }), /not in the register/],
    ['an invoice that is taken', check({ free: false, status: 'Pledged' }), /Pledged/],
    ['weak proof', check({ level: 1 }), /level 1/],
    ['an advance above the limit', { ...good, maxAdvance: 6.99 }, /allows 6\.99/],
    ['an invoice that is due too soon', { ...good, dueInDays: 2.5 }, /due in 2 days/],
    [
      'a buyer who was often late',
      { ...good, buyerRecord: { financed: 4, paid_by_due: 2, overdue: 1, late_now: 0, paid_late: 1, disputed: 1 } },
      /late or disputed on 2 of 4/,
    ],
    [
      'a buyer who is late right now',
      { ...good, buyerRecord: { financed: 9, paid_by_due: 8, overdue: 1, late_now: 1, paid_late: 0, disputed: 0 } },
      /1 overdue invoice that nobody has seen paid/,
    ],
  ])('decline %s', (_, facts, why) => {
    const decision = decide(application, facts, rules);
    expect(decision.accept).toBe(false);
    expect(decision.reasons.join()).toMatch(why);
  });
});

describe("the buyer's payment record", () => {
  it('counts for the buyer when it is good, and says so when there is none', () => {
    const record = (r: Partial<NonNullable<Facts['buyerRecord']>>) => ({
      financed: 4,
      paid_by_due: 4,
      overdue: 0,
      late_now: 0,
      paid_late: 0,
      disputed: 0,
      ...r,
    });
    expect(decide(application, { ...good, buyerRecord: record({}) }, rules).reasons).toContain(
      'The buyer paid 4 of 4 financed invoices by the due date.',
    );
    expect(decide(application, { ...good, buyerRecord: record({ overdue: 1, paid_by_due: 3 }) }, rules).accept).toBe(
      true,
    );
    expect(
      decide(application, { ...good, buyerRecord: record({ financed: 0, paid_by_due: 0 }) }, rules).reasons,
    ).toContain('The buyer has no payment record yet.');
    expect(decide(application, good, rules).reasons).toContain('No payment record was read.');
  });
});

describe('budget', () => {
  it('never goes over, and refuses amounts that would give money back', () => {
    const budget = new Budget(0.0025);
    expect([budget.take(10_000n), budget.take(10_000n), budget.take(10_000n)]).toEqual([true, true, false]);
    expect(budget.take(-10_000n)).toBe(false);
    expect(budget.take(5_000n)).toBe(true);
    expect(budget.spent).toBe(25_000n);
  });
});

it('the memo states the decision, its reason and its cost', () => {
  const facts = check({ free: false, status: 'Pledged' });
  const text = memo(
    [
      {
        application,
        facts,
        decision: decide(application, facts, rules),
        key: 'ab'.repeat(32),
        payment: { hash: 'cd'.repeat(32), usdc: 0.001, seconds: 5 },
      },
    ],
    { checks: 0.001, advances: 0 },
    new Date('2026-12-17'),
  );
  expect(text).toContain('1 applications, 0 accepted');
  expect(text).toContain('## Decline: Steel parts');
  expect(text).toContain('Check paid with 0.001 USDC');
});
