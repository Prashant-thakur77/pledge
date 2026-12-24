// Writes a content policy into every exported page: only the site's own scripts run,
// and the page talks only to the addresses below. The site keeps test keys in the
// browser, so a script that got in from elsewhere could read them. Each page lists
// the hashes of its own inline scripts. `frame-ancestors` works only as a header:
// see public/_headers.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const out = fileURLToPath(new URL('../out/', import.meta.url));

const CONNECT = [
  "'self'",
  'data:', // the prover unpacks its own code from one; nothing can be sent there
  'https://soroban-testnet.stellar.org', 'https://horizon-testnet.stellar.org', 'https://friendbot.stellar.org',
  'https://testanchor.stellar.org', // the withdrawal
  'https://crs.aztec-cdn.foundation', 'https://crs.aztec-labs.com', // public setup points of the prover
  'http://localhost:*', // the same build runs against a local network
];

const policy = (hashes: string[]) => [
  "default-src 'self'",
  `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}`,
  "worker-src 'self' blob:",
  `connect-src ${CONNECT.join(' ')}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://stellar.creit.tech", // logos in the wallet picker
  "font-src 'self' data:",
  "base-uri 'self'", "form-action 'self'", "object-src 'none'",
].join('; ');

const pages = readdirSync(out).filter((name) => name.endsWith('.html'));
for (const name of pages) {
  const html = readFileSync(out + name, 'utf8');
  const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  const hashes = new Set(inline.map((text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`));
  const written = html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${policy([...hashes])}"/>`);
  if (written === html) throw new Error(`${name} has no <head>`);
  writeFileSync(out + name, written);
}
console.log(`Content policy written into ${pages.length} pages`);
