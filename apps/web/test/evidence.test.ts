import { Keypair } from '@stellar/stellar-sdk';
import { toHex, unverifiedKey } from '@pledge/sdk';
import { expect, it } from 'vitest';
import { evidenceOf, readDocument } from '../src/lib/evidence';

const seller = Keypair.random().publicKey();
const secret = new Uint8Array(32).fill(7);

it('gives an invoice without proof the same key when it is sent again, so that it cannot be registered twice', () => {
  const text = 'Invoice 4711';
  const reading = readDocument('NONE', text, '120.00');
  const [first, second] = [0, 1].map(() => evidenceOf('NONE', { text, reading, seller, secret }));
  expect(toHex(first!.key)).toBe(toHex(second!.key));
  expect(first!.evidence.tag).toBe('Unverified');
  if (first!.evidence.tag !== 'Unverified') return;
  const [claim] = first!.evidence.values;
  expect(claim).toMatchObject({ currency: 'USD', face: 12_000n });
  // The register makes the key in the same way.
  expect(toHex(first!.key)).toBe(toHex(unverifiedKey(seller, new Uint8Array(claim.commitment))));
});

it('reads an amount only where the document has none', () => {
  expect(readDocument('NONE', 'x', '1,20').face).toBe(120n);
  expect(readDocument('NONE', 'x', 'much').face).toBeUndefined();
  expect(() => readDocument('IN', 'not a code', '5')).toThrow();
});
