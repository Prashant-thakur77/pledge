import { expect, test } from 'vitest';
import { type AnchorTransaction, endedBadly, payAnchor, stageOf } from '../src/lib/anchor';

test('every state of a SEP-24 withdrawal has a place on the page', () => {
  const place = (status: string) => [stageOf({ status }), endedBadly({ status }) !== undefined] as const;
  expect(stageOf()).toBe(0);
  expect(endedBadly()).toBeUndefined();
  expect(place('incomplete')).toEqual([1, false]);
  expect(place('pending_user_transfer_start')).toEqual([2, false]);
  for (const waiting of [
    'pending_user_transfer_complete',
    'pending_external',
    'pending_anchor',
    'on_hold',
    'pending_stellar',
    'pending_trust',
    'pending_user',
  ])
    expect(place(waiting)).toEqual([3, false]);
  expect(place('completed')).toEqual([4, false]);
  for (const over of ['error', 'expired', 'refunded', 'no_market', 'too_small', 'too_large'])
    expect(place(over)[1]).toBe(true);
});

test('no money goes to an anchor without the memo that it asks for', async () => {
  const account = 'GCHLHDBOKG2JWMJQBTLSL5XG6NO7ESXI2TAQKZXCXWXB5WI2X6W233PR';
  const pay = (type: string) =>
    payAnchor(
      {} as never,
      '',
      {} as never,
      {
        withdraw_anchor_account: account,
        withdraw_memo: '12345',
        withdraw_memo_type: type,
        amount_in: '5',
      } as AnchorTransaction,
      async () => {
        throw new Error('sent');
      },
    );
  for (const type of ['text', 'hash']) await expect(pay(type), type).rejects.toThrow('Nothing was sent');
});
