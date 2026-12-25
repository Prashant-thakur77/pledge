// Registers an Indian e-invoice privately: turns its signed QR code into the
// `IndiaProof` evidence. All of it runs where it is called, so in a browser the
// QR code never leaves the page.
import { BackendType, Barretenberg, UltraHonkBackend } from '@aztec-foundation/bb.js';
import { Noir } from '@noir-lang/noir_js';
import { DocumentError, type Evidence } from '@pledge/sdk';
import { circuit } from './circuit.ts';
import { circuitInputs } from './inputs.ts';

export { gates } from './circuit.ts';

/** Points of the public setup that this circuit needs. 4 MB, kept by the browser. */
const SETUP_POINTS = 2 ** 17;

export type Step = 'load' | 'solve' | 'prove';

export interface ProveOptions {
  /** Modulus of the government key that signed the QR code: `gov_key(kid)`. */
  modulus: Uint8Array;
  /** The register's `id_salt`. */
  idSalt: Uint8Array;
  /**
   * 32 random bytes that hide who the buyer is. Whoever has them and the
   * buyer's tax number can check the invoice against the register.
   */
  blind: Uint8Array;
  /** More than one needs a page with shared memory (COOP and COEP headers). */
  threads?: number;
  onStep?: (step: Step) => void;
}

/** 32 random bytes to hide a buyer with. Keep them: nobody can work them out again. */
export const newBlind = (): Uint8Array => crypto.getRandomValues(new Uint8Array(32));

/** Proves that the government signed this QR code, without showing it. */
export async function proveIndiaQr(token: string, options: ProveOptions): Promise<Evidence> {
  const { modulus, idSalt, blind, threads = 1, onStep } = options;
  for (const salt of [idSalt, blind]) if (salt.length !== 32) throw new TypeError('A salt has 32 bytes.');
  const { shown, inputs } = circuitInputs(token, { modulus, sellerSalt: idSalt, buyerSalt: blind });

  onStep?.('load');
  const browser = typeof window !== 'undefined';
  const api = await Barretenberg.new({
    backend: browser ? BackendType.WasmWorker : BackendType.Wasm,
    threads,
    srsSize: SETUP_POINTS,
  });
  try {
    onStep?.('solve');
    let witness: Uint8Array;
    try {
      ({ witness } = await new Noir(circuit).execute(inputs));
    } catch (cause) {
      throw new DocumentError('This QR code was not signed by the government key it names.', { cause });
    }
    onStep?.('prove');
    const { proof } = await new UltraHonkBackend(circuit.bytecode, api).generateProof(witness, {
      verifierTarget: 'evm',
    });
    return { tag: 'IndiaProof', values: [{ ...shown, proof }] };
  } finally {
    await api.destroy();
  }
}
