import { readFileSync } from 'node:fs';
import type { rpc, xdr } from '@stellar/stellar-sdk';

/** An outcome in capitals happened. A refusal has the name of the contract's error, or its number. */
export const succeeds = (o: { outcome?: unknown; code?: unknown }) =>
  typeof o.code !== 'number' && !/^REFUSED|^[A-Z][a-z]/.test(String(o.outcome ?? 'DONE'));

/** The number of the contract's error in a failed transaction, and the event that holds it. */
export function codeOf(
  tx: rpc.Api.GetTransactionResponse | { diagnosticEventsXdr: xdr.DiagnosticEvent[] },
): { code: number; event: xdr.DiagnosticEvent } | undefined {
  for (const event of ('diagnosticEventsXdr' in tx && tx.diagnosticEventsXdr) || []) {
    const code = /"contract":(\d+)/.exec(JSON.stringify(event.toJson()))?.[1];
    if (code) return { code: Number(code), event };
  }
  return undefined;
}

export interface Refusal {
  hash: string;
  outcome: string;
  from: string;
}
/** Every refused testnet transaction that the result files name, once. */
export function refusalsIn(results: URL, files: string[]): Refusal[] {
  const found = new Map<string, Refusal>();
  const look = (value: unknown, from: string) => {
    if (!value || typeof value !== 'object') return;
    const o = value as Record<string, unknown>;
    for (const name of ['hash', 'tx', 'transaction', 'payment']) {
      const hash = o[name];
      if (typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash) && !succeeds(o) && !found.has(hash))
        found.set(hash, { hash, outcome: String(o.outcome ?? `error ${String(o.code)}`), from });
    }
    for (const v of Object.values(o)) look(v, from);
  };
  for (const file of files.filter((f) => f.endsWith('.json') && f !== 'refusals.json')) {
    const r = JSON.parse(readFileSync(new URL(file, results), 'utf8'));
    look(r.network === 'testnet' ? r : r.network ? undefined : r.networks?.testnet, file);
  }
  return [...found.values()];
}
