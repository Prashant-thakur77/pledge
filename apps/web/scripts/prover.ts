// Puts the browser build of the prover where the site serves it, at /prover/.
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
rmSync(at('../public/prover'), { recursive: true, force: true });
cpSync(at('../../../packages/prover/dist/browser'), at('../public/prover'), { recursive: true });
