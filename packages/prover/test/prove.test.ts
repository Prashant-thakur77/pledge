import { UltraHonkBackend, BackendType, Barretenberg } from '@aztec-foundation/bb.js';
import { readFileSync } from 'node:fs';
import { DocumentError, fromHex } from '@pledge/sdk';
import { expect, it } from 'vitest';
import { circuit } from '../src/circuit.ts';
import { newBlind, proveIndiaQr, type Step } from '../src/index.ts';
import { circuitInputs } from '../src/inputs.ts';

const f = JSON.parse(readFileSync(new URL('../../../fixtures/proofs.json', import.meta.url), 'utf8'));
const idSalt = new Uint8Array(32).fill(7);

it('makes a proof that the verifier accepts for these values only', { timeout: 300_000 }, async () => {
  const blind = newBlind();
  const steps: Step[] = [];
  const evidence = await proveIndiaQr(f.token, {
    modulus: fromHex(f.modulus),
    idSalt,
    blind,
    onStep: (s) => steps.push(s),
  });
  expect(steps).toEqual(['load', 'solve', 'prove']);
  if (evidence.tag !== 'IndiaProof') throw new Error('not a proof');
  const { proof } = evidence.values[0];
  expect(proof.length).toBe(9152);

  const { inputs } = circuitInputs(f.token, { modulus: fromHex(f.modulus), sellerSalt: idSalt, buyerSalt: blind });
  const field = (v: string) => `0x${BigInt(v).toString(16).padStart(64, '0')}`;
  const publicInputs = ['modulus', 'key', 'seller_ref', 'buyer_ref', 'total', 'issued']
    .flatMap((name) => inputs[name] as string | string[])
    .map(field);
  const api = await Barretenberg.new({ backend: BackendType.Wasm, threads: 1, srsSize: 2 ** 17 });
  const backend = new UltraHonkBackend(circuit.bytecode, api);
  expect(await backend.verifyProof({ proof, publicInputs }, { verifierTarget: 'evm' })).toBe(true);
  publicInputs[24] = field('0x35303030');
  expect(await backend.verifyProof({ proof, publicInputs }, { verifierTarget: 'evm' })).toBe(false);
  await api.destroy();
});

it('says what is wrong with a QR code it cannot prove', async () => {
  const wrong = { modulus: fromHex(f.modulus).map((b, i) => (i === 9 ? b ^ 1 : b)), idSalt, blind: newBlind() };
  await expect(proveIndiaQr(f.token, wrong)).rejects.toThrow(/not signed by the government key/);
  await expect(proveIndiaQr('a.b', wrong)).rejects.toBeInstanceOf(DocumentError);
  await expect(proveIndiaQr(f.token, { ...wrong, blind: new Uint8Array(16) })).rejects.toBeInstanceOf(TypeError);
});
