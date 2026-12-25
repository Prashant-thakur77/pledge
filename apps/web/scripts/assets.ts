// Puts what the browser loads by address where the site serves it: the prover at
// /prover/, and the picture formats of the PDF reader at /pdf/. Also packs the client
// library, so that `npm install <site>/pledge-sdk.tgz` works.
import { execFileSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
rmSync(at('../public/prover'), { recursive: true, force: true });
cpSync(at('../../../packages/prover/dist/browser'), at('../public/prover'), { recursive: true });
rmSync(at('../public/pdf'), { recursive: true, force: true });
cpSync(at('../node_modules/pdfjs-dist/wasm'), at('../public/pdf'), {
  recursive: true,
  filter: (from) => !from.includes('quickjs'),
});
execFileSync('pnpm', ['pack', '--out', at('../public/pledge-sdk.tgz')], {
  cwd: at('../../../packages/sdk'),
  stdio: ['ignore', 'ignore', 'inherit'],
});
