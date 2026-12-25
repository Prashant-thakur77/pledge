// Opens every link in the public documents and on the live site's pages.
// Usage: node scripts/check-links.ts
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, normalize } from 'node:path';
import { root } from './lib/net.ts';

const SITE = 'https://pledge.prashantthakur.dev';
const REPO = 'https://github.com/Prashant-thakur77/pledge/blob/main/';
const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '*.md', 'apps/web/public/llms.txt'],
  { cwd: root, encoding: 'utf8' },
)
  .trim()
  .split('\n');
const where = new Map<string, string>();
const broken: string[] = [];
const inRepo = (path: string, from: string) => {
  if (!existsSync(root + path)) broken.push(`${from}: no file ${path}`);
};
const add = (link: string, from: string) => {
  const url = link.split('#')[0]!;
  if (url.startsWith(REPO)) inRepo(url.slice(REPO.length), from);
  else if (url.startsWith('http') && !/localhost|127\.0\.0\.1/.test(url)) where.set(url, where.get(url) ?? from);
};

for (const file of files) {
  const text = readFileSync(root + file, 'utf8');
  for (const [, link] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(https?:|#|mailto:)/.test(link!)) add(link!, file);
    else if (link!.startsWith('/')) add(SITE + link, file);
    else inRepo(normalize(`${dirname(file)}/${link!.split('#')[0]}`), file);
  }
  // An address inside code is an example, not a link.
  for (const [link] of text.replace(/```[\s\S]*?```|`[^`]*`/g, '').matchAll(/(?<!\]\()https?:\/\/[^\s)<>"'`|]+/g))
    add(link.replace(/[.,;:]+$/, ''), file);
}
for (const page of ['/', '/seller', '/factor', '/buyer', '/explorer', '/withdraw', '/evidence']) {
  const html = await (await fetch(SITE + page)).text();
  for (const [, href] of html.matchAll(/<a [^>]*href="([^"]+)"/g))
    add(new URL(href!.replaceAll('&amp;', '&'), SITE).href, page);
}

/** These answer automated visitors with a refusal, so a refusal from them proves nothing. */
const unsure: string[] = [];
const queue = [...where.keys()];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let url = queue.pop(); url; url = queue.pop()) {
      let status = 0;
      for (let i = 0; i < 3 && !(status >= 200 && status < 400); i++) {
        status = await fetch(url, {
          headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) link-check' },
          signal: AbortSignal.timeout(20_000),
        }).then(
          (r) => {
            void r.body?.cancel();
            return r.status;
          },
          () => 0,
        );
        if (status === 404) break;
        if (!(status >= 200 && status < 400)) await new Promise((done) => setTimeout(done, 2000));
      }
      if ([401, 403, 405, 429].includes(status)) unsure.push(`${status} ${url} (${where.get(url)})`);
      else if (!(status >= 200 && status < 400)) broken.push(`${status || 'no answer'} ${url} (${where.get(url)})`);
    }
  }),
);
console.log(`${where.size} links, ${broken.length} broken, ${unsure.length} refused automated visitors`);
for (const line of [...broken, ...unsure.map((u) => `open by hand: ${u}`)]) console.log(line);
process.exitCode = broken.length ? 1 : 0;
