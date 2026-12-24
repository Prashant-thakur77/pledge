import { expect, test } from 'vitest';
import { endedBadly, stageOf } from '../src/lib/anchor';

test('every state of a SEP-24 withdrawal has a place on the page', () => {
  const place = (status: string) => [stageOf({ status }), endedBadly({ status }) !== undefined] as const;
  expect(stageOf()).toBe(0);
  expect(endedBadly()).toBeUndefined();
  expect(place('incomplete')).toEqual([1, false]);
  expect(place('pending_user_transfer_start')).toEqual([2, false]);
  for (const waiting of ['pending_user_transfer_complete', 'pending_external', 'pending_anchor', 'on_hold', 'pending_stellar', 'pending_trust', 'pending_user'])
    expect(place(waiting)).toEqual([3, false]);
  expect(place('completed')).toEqual([4, false]);
  for (const over of ['error', 'expired', 'refunded', 'no_market', 'too_small', 'too_large']) expect(place(over)[1]).toBe(true);
});
