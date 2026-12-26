import { expect, it } from 'vitest';
import { codeOf } from '../src/lib/announced';

const now = { wasm_hash: 'aa' };
const next = { wasm_hash: 'bb', ready_at: '2026-12-26T09:52:39.000Z' };
const ready = Date.parse(next.ready_at);

it('takes the announced code of the register for right as soon as anyone may carry the change out', () => {
  expect(codeOf('aa', now, next, ready).right).toBe(true);
  expect(codeOf('bb', now, next, ready - 1)).toMatchObject({ right: false, text: expect.stringContaining('bb') });
  expect(codeOf('bb', now, next, ready).right).toBe(true);
  expect(codeOf('cc', now, next, ready).right).toBe(false);
  expect(codeOf('bb', now, undefined, ready).right).toBe(false);
});
