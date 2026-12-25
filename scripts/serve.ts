// Serves the site built here against the contracts on testnet. It needs Node and
// nothing else: no Docker, no keys, no wallet. The browser talks to testnet
// itself. Only /api and /v1 go to the hosted service, which pays the network
// fees and gives out test money.
// Usage: pnpm start (set PORT or SERVICE_URL to change where)
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { root } from './lib/net.ts';

const site = join(root, 'apps/web/out');
const service = process.env.SERVICE_URL ?? 'https://pledge.prashantthakur.dev';
const port = Number(process.env.PORT ?? 3000);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webp': 'image/webp',
};
if (!existsSync(join(site, 'index.html')))
  throw new Error('the site is not built: run pnpm start, or pnpm -r build first');

/** The file for a path, never one outside the site. The exported site has one .html file per page. */
function fileFor(path: string): string | undefined {
  let clean: string;
  try {
    clean = normalize(decodeURIComponent(path)).replace(/\/$/, '');
  } catch {
    return undefined;
  }
  const file = join(site, clean === '' ? 'index.html' : clean);
  if (!file.startsWith(site)) return undefined;
  return [file, `${file}.html`].find((f) => existsSync(f) && statSync(f).isFile());
}

createServer(async (req, res) => {
  let pathname = req.url ?? '/';
  try {
    // Joined, not resolved: a path like // is no address of its own and would throw.
    const url = new URL(`http://localhost${pathname.startsWith('/') ? '' : '/'}${pathname}`);
    pathname = url.pathname;
    if (/^\/(api|v1)\//.test(pathname)) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const headers = Object.fromEntries(
        ['accept', 'content-type', 'payment-signature'].flatMap((h) =>
          req.headers[h] ? [[h, String(req.headers[h])]] : [],
        ),
      );
      const answer = await fetch(service + pathname + url.search, {
        method: req.method,
        headers,
        ...(chunks.length && { body: Buffer.concat(chunks) }),
      });
      const kept = ['content-type', 'payment-required', 'payment-response'].flatMap((h) =>
        answer.headers.get(h) ? [[h, answer.headers.get(h)!]] : [],
      );
      res.writeHead(answer.status, Object.fromEntries(kept));
      // Awaited, so that an answer cut off half way ends this request and not the server.
      if (answer.body) await pipeline(Readable.fromWeb(answer.body as import('node:stream/web').ReadableStream), res);
      else res.end();
      return;
    }
    const file = fileFor(pathname);
    res.writeHead(file ? 200 : 404, { 'content-type': TYPES[extname(file ?? '.html')] ?? 'application/octet-stream' });
    await pipeline(createReadStream(file ?? join(site, '404.html')), res);
  } catch (e) {
    console.error(`${req.method} ${pathname}: ${(e as Error).message}`);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'The hosted service did not answer. Try again in a minute.' }));
  }
})
  .on('error', (e: NodeJS.ErrnoException) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is taken. Choose another: PORT=3100 pnpm start` : e.message);
    process.exit(1);
  })
  .listen(port, () =>
    console.log(`PLEDGE is on http://localhost:${port}\nContracts: Stellar testnet. Fees and test money: ${service}`),
  );
