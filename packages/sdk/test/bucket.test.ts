import { expect, it } from 'vitest';
import { bucket } from '../src/index.ts';

it('puts every amount in exactly one range', () => {
  expect(
    ['0', '1', '99', '100', '199', '200', '89762', '50000', '49999', '100000000'].map((n) => bucket(BigInt(n))),
  ).toEqual(['0', '0-1', '0-1', '1-2', '1-2', '2-5', '500-1000', '500-1000', '200-500', '1000000-2000000']);
});
