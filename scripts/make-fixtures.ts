// Writes fixtures/keys.json, which the Rust and TypeScript tests both check.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  accountRef,
  ackKey,
  checkDigit,
  identifierHash,
  parseChave,
  parseIndiaQr,
  sha256,
  toHex,
  unverifiedKey,
  utf8,
} from '../packages/sdk/dist/index.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const salt = sha256(utf8('pledge fixtures'));
const token = readFileSync(`${root}fixtures/in/nic_published_sample.jwt`, 'utf8').trim();
const india = parseIndiaQr(token);

// Synthetic access keys covering every state and check digit. They belong to no real company.
const states = '11 12 13 14 15 16 17 21 22 23 24 25 26 27 28 29 31 32 33 35 41 42 43 50 51 52 53'.split(' ');
const brazil = states.map((state, i) => {
  const month = String((i % 12) + 1).padStart(2, '0');
  const issuer = String(11_111_111_000_100 + i).padStart(14, '0');
  const body = `${state}24${month}${issuer}55001${String(i + 1).padStart(9, '0')}1${String(i * 7919).padStart(8, '0')}`;
  const chave = body + checkDigit(body);
  return { chave, key: toHex(parseChave(chave).key), seller_ref: toHex(identifierHash(salt, issuer)) };
});

const accounts = [
  'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
];
const reference = sha256(utf8('INV-1'));
writeFileSync(
  `${root}fixtures/keys.json`,
  JSON.stringify(
    {
      salt: toHex(salt),
      india: {
        key: toHex(india.key),
        seller_ref: toHex(identifierHash(salt, india.sellerGstin)),
        buyer_ref: toHex(identifierHash(salt, india.buyerGstin)),
        face: Number(india.face),
        issued: india.issued,
      },
      brazil,
      accounts: accounts.map((account) => ({
        account,
        reference: toHex(reference),
        ack_key: toHex(ackKey(account, reference)),
        unverified_key: toHex(unverifiedKey(account, reference)),
        account_ref: toHex(accountRef(account)),
      })),
    },
    null,
    2,
  ) + '\n',
);
