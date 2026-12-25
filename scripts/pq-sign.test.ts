import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PUBLIC_KEY_LEN, SIGNATURE_LEN, fromHex, keygen, sign, verify } from './pq-sign.ts';

const seed = new Uint8Array(32).fill(1);
const payload = new Uint8Array(32).fill(42);

test('a signature made by the script verifies', () => {
  const { publicKey } = keygen(seed);
  const signature = sign(seed, payload);
  assert.equal(publicKey.length, PUBLIC_KEY_LEN);
  assert.equal(signature.length, SIGNATURE_LEN);
  assert.ok(verify(publicKey, payload, signature));
});

test('a changed signature, payload or key does not verify', () => {
  const { publicKey } = keygen(seed);
  const signature = sign(seed, payload);
  const flip = (b: Uint8Array, i: number) => b.map((x, j) => (j === i ? x ^ 1 : x));
  assert.ok(!verify(publicKey, payload, flip(signature, 0)));
  assert.ok(!verify(publicKey, flip(payload, 31), signature));
  assert.ok(!verify(keygen(new Uint8Array(32).fill(2)).publicKey, payload, signature));
});

test('the same seed always gives the same key', () => {
  assert.deepEqual(keygen(seed).publicKey, keygen(Uint8Array.from(seed)).publicKey);
});

test('only 32-byte payloads are signed', () => {
  assert.throws(() => sign(seed, new Uint8Array(31)));
  assert.throws(() => fromHex('abc', 32, 'x'));
});

test('the command line signs what it is given', () => {
  const script = fileURLToPath(new URL('./pq-sign.ts', import.meta.url));
  const run = (args: string[], env = {}) =>
    JSON.parse(execFileSync(process.execPath, [script, ...args], { env: { ...process.env, ...env } }).toString());
  const key = run(['keygen', Buffer.from(seed).toString('hex')]);
  const out = run(['sign', Buffer.from(payload).toString('hex')], { PQ_SEED: key.seed });
  assert.equal(out.public_key, key.public_key);
  assert.ok(
    verify(fromHex(out.public_key, PUBLIC_KEY_LEN, 'key'), payload, fromHex(out.signature, SIGNATURE_LEN, 'sig')),
  );
});
