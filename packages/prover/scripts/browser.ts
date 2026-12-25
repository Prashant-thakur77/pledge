// Builds dist/browser: the prover as plain files that any page can import from
// one folder. The large parts load only when a proof is made.
import { cpSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = `${root}dist/browser`;
const require = createRequire(import.meta.url);
const noir = createRequire(require.resolve('@noir-lang/noir_js'));
const library = (from: NodeRequire, name: string) => {
  const at = from.resolve(name);
  return at.slice(0, at.indexOf(name) + name.length);
};
const workers = `${library(require, '@aztec-foundation/bb.js')}/dest/browser/barretenberg_wasm`;

rmSync(out, { recursive: true, force: true });
await build({
  // The library starts its workers from files of these names beside it.
  entryPoints: {
    index: `${root}src/index.ts`,
    'main.worker': `${workers}/barretenberg_wasm_main/factory/browser/main.worker.js`,
    'thread.worker': `${workers}/barretenberg_wasm_thread/factory/browser/thread.worker.js`,
  },
  outdir: out,
  chunkNames: '[name]-[hash]',
  bundle: true,
  splitting: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  define: { global: 'globalThis' },
});
// The compiled parts of Noir, which it loads from beside itself.
for (const [name, file] of [
  ['acvm_js', 'acvm_js_bg.wasm'],
  ['noirc_abi', 'noirc_abi_wasm_bg.wasm'],
] as const) {
  cpSync(join(library(noir, `@noir-lang/${name}`), 'web', file), join(out, file));
}
