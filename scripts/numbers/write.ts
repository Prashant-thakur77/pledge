// How a number, a link or a table is written in a document.
import labels from '../../eval/labels.json' with { type: 'json' };
import { deployment } from './results.ts';

export const n = (x: number) => x.toLocaleString('en-US');
export const pct = (x: number) => `${Number(x.toFixed(1))}%`;
export const explorer = (kind: string, id: string) => `https://stellar.expert/explorer/testnet/${kind}/${id}`;
export const tx = (hash: string) => `[${hash.slice(0, 8)}](${explorer('tx', hash)})`;
export const contract = (id: string) => `[\`${id}\`](${explorer('contract', id)})`;
export const table = (head: string[], rows: (string | number)[][]) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');

export const swapSteps = (steps: { step: string; outcome: string; hash: string; fee_stroops: number }[]) =>
  table(
    ['Step', 'Result', 'Fee (XLM)', 'Transaction'],
    steps.map((s) => [s.step, `\`${s.outcome}\``, (s.fee_stroops / 1e7).toFixed(4), tx(s.hash)]),
  );
/** A moment, to the minute. */
export const minute = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
interface Upgrade {
  wasm_hash: string;
  replaces: string;
  ready_at: string;
  propose_tx: string;
  execute_tx?: string;
  executed_at?: string;
}
/** The versions of the register, in the order the governance announced them. */
export const upgrades: Upgrade[] = deployment.upgrades;
export const latest = upgrades.at(-1)!;

export type Run = { generated_at: string; network?: string; wasm_hash?: string };
const versions = [...upgrades.slice(0, 1).map((u) => u.replaces), ...upgrades.map((u) => u.wasm_hash)];
/** By the code it names, where it ran on another register. Otherwise by what the public register ran at that time. */
const versionOf = (r: Run) => {
  if (!r.wasm_hash) return 1 + upgrades.filter((u) => u.executed_at && r.generated_at >= u.executed_at).length;
  if (!versions.includes(r.wasm_hash)) throw new Error(`No version of the register has the code ${r.wasm_hash}.`);
  return 1 + versions.indexOf(r.wasm_hash);
};

/** The network a result came from, and on testnet the version of the register. */
export const ranOn = (r: Run) => (r.network !== 'testnet' ? 'a local network' : `testnet, version ${versionOf(r)}`);

/** Says which version a testnet result was measured on, when a later one runs now. */
export const measuredOn = (r: Run) =>
  ranOn(r) === `testnet, version ${1 + upgrades.filter((u) => u.executed_at).length}`
    ? ''
    : ` (${ranOn(r).replace('testnet, ', '')} of the contract)`;

/** A change that the governance announced, and whether it has run. */
export const waits = (
  c: { ready_at: string; propose_tx: string; execute_tx?: string },
  done: string,
  waiting: string,
) =>
  c.execute_tx
    ? `${done} (${tx(c.execute_tx)}), after two days in public.`
    : `${waiting} It is proposed (${tx(c.propose_tx)}), waits two days in public like every change, and can run from ${minute(c.ready_at)}.`;

/** What the documents call each operation of the register. */
export const OPERATIONS: Record<string, string> = labels.operations;

/** The parts of the documents that a script writes, by the name in the comment around them. */
export type Blocks = Record<string, () => string>;
