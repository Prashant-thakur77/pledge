// Writes fixtures/proofs.json: private registrations that the contract tests
// check. The invoices are synthetic, except for the published sample. The key
// that signs them is thrown away, so every run gives new ones.
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { toHex } from '../packages/sdk/dist/index.js';
import { proveIndiaQr } from '../packages/prover/dist/index.js';
import { TEST_KID, testQr } from './lib/invoices.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const publicModulus = (pem: string) => {
  const body = Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64');
  // SubjectPublicKeyInfo of a 2048-bit key: the modulus, then the exponent 65537.
  return new Uint8Array(body.subarray(body.length - 256 - 5, body.length - 5));
};

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const modulus = publicModulus(publicKey.export({ type: 'spki', format: 'pem' }) as string);

// The seller, buyer and salt of the contract tests.
const [seller, buyer] = ['29AAAAA0000A1ZT', '27BBBBB0000B1ZT'];
const idSalt = new Uint8Array(32).fill(7);
const invoice = (number: string, issued: string) =>
  testQr({ sellerGstin: seller, buyerGstin: buyer, number, total: 100000.5, issued: new Date(issued) }, pem);

const open = invoice('INV/1', '2026-12-10T04:30:00Z');
const recent = invoice('INV/2', '2026-12-16T12:00:00Z');
const published = readFileSync(`${root}fixtures/in/nic_published_sample.jwt`, 'utf8').trim();
const nic = publicModulus(readFileSync(`${root}fixtures/in/keys/nic_irp1_4DE1544A.pem`, 'utf8'));

async function claim(token: string, blind: number, key = modulus, salt = idSalt) {
  const evidence = await proveIndiaQr(token, { modulus: key, idSalt: salt, blind: new Uint8Array(32).fill(blind) });
  if (evidence.tag !== 'IndiaProof') throw new Error('not a proof');
  return Object.fromEntries(Object.entries(evidence.values[0]).map(([k, v]) => [k, toHex(v)]));
}

writeFileSync(
  `${root}fixtures/proofs.json`,
  JSON.stringify(
    {
      kid: TEST_KID,
      modulus: toHex(modulus),
      token: open,
      published: await claim(published, 9, nic),
      invoice: await claim(open, 9),
      other_blind: await claim(open, 8),
      other_salt: await claim(open, 9, modulus, new Uint8Array(32).fill(8)),
      recent: await claim(recent, 9),
    },
    null,
    2,
  ) + '\n',
);
