// Writes a content policy into every exported page: only the site's own scripts run,
// and the page talks only to the addresses below. The site keeps test keys in the
// browser, so a script that got in from elsewhere could read them. Each page lists
// the hashes of its own inline scripts. `frame-ancestors` works only as a header:
// see public/_headers.
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const out = fileURLToPath(new URL('../out/', import.meta.url));

const CONNECT = [
  "'self'",
  'data:', // the prover unpacks its own code from one; nothing can be sent there
  'https://soroban-testnet.stellar.org',
  'https://horizon-testnet.stellar.org',
  'https://friendbot.stellar.org',
  'https://testanchor.stellar.org', // the withdrawal
  'https://crs.aztec-cdn.foundation',
  'https://crs.aztec-labs.com', // public setup points of the prover
  'http://localhost:*', // the same build runs against a local network
];

const policy = (hashes: string[]) =>
  [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}`,
    "worker-src 'self' blob:",
    `connect-src ${CONNECT.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://stellar.creit.tech", // logos in the wallet picker
    "font-src 'self' data:",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');

const CHARSET = '<meta charSet="utf-8"/>';
const pages = readdirSync(out).filter((name) => name.endsWith('.html'));
for (const name of pages) {
  const html = readFileSync(out + name, 'utf8');
  const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  const hashes = new Set(inline.map((text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`));
  if (!html.includes('<head>') || !html.includes(CHARSET))
    throw new Error(`${name} has no <head> with a character set`);
  // Browsers look for the character set in the first 1,024 bytes, so it stays in front of the long policy.
  const top = `<head>${CHARSET}<meta http-equiv="Content-Security-Policy" content="${policy([...hashes])}"/>`;
  writeFileSync(
    out + name,
    html.replace(CHARSET, '').replace('<head>', () => top),
  );
}

// Without `no-transform` the host puts a visitor counter of its own into each page.
// The policy above refuses it, which leaves an error in every visitor's console.
// The price is that the host no longer compresses the page itself. Scripts and
// styles stay compressed.
for (const name of pages) {
  const path = `/${name.replace(/\.html$/, '').replace(/^index$/, '')}`;
  appendFileSync(`${out}_headers`, `\n${path}\n  Cache-Control: public, max-age=0, must-revalidate, no-transform\n`);
}
console.log(`Content policy written into ${pages.length} pages`);
