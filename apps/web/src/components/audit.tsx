'use client';
import { sha256, toHex } from '@pledge/sdk';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { count } from '@/lib/format';
import { useSession } from '@/lib/session';
import { Notice, TaskButton, useTask } from './ui';

const HORIZON = 'https://horizon-testnet.stellar.org';
interface Answer {
  found: boolean;
  successful?: boolean;
  ledger?: number;
}

// Every transaction on the page registers here, so that one button can check them all. A page may show one twice, and
// the ones of the page before must go.
const expected = new Map<string, { success: boolean; shown: number }>();
let answers: ReadonlyMap<string, Answer> = new Map();
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
function store(hash: string, answer: Answer) {
  answers = new Map(answers).set(hash, answer);
  listeners.forEach((f) => f());
}
const none: ReadonlyMap<string, Answer> = new Map();
const useAnswers = () =>
  useSyncExternalStore(
    subscribe,
    () => answers,
    () => none,
  );

/** A link to a transaction. `refused` says that the contract turned it down. */
export function TxLink({ hash, refused = false }: { hash: string; refused?: boolean }) {
  const answer = useAnswers().get(hash);
  useEffect(() => {
    const link = { success: !refused, shown: (expected.get(hash)?.shown ?? 0) + 1 };
    expected.set(hash, link);
    return () => {
      const left = expected.get(hash)!;
      if (left.shown > 1) expected.set(hash, { ...left, shown: left.shown - 1 });
      else expected.delete(hash);
    };
  }, [hash, refused]);
  return (
    <>
      <a
        className="link wrap-anywhere"
        href={`https://stellar.expert/explorer/testnet/tx/${hash}`}
        target="_blank"
        rel="noreferrer"
      >
        <span className="mono">{hash.slice(0, 10)}</span>
      </a>
      {answer && (
        <span
          className={`ml-2 text-[0.85rem] font-medium whitespace-nowrap ${answer.found && answer.successful === !refused ? 'text-ok' : 'text-red'}`}
        >
          {!answer.found
            ? 'not found'
            : `${answer.successful ? 'succeeded' : 'refused'}, ledger ${count(answer.ledger!)}`}
        </span>
      )}
    </>
  );
}

async function ask(hash: string): Promise<Answer> {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${HORIZON}/transactions/${hash}`, { signal: AbortSignal.timeout(15_000) }).catch(
      () => undefined,
    );
    if (r?.ok) return { found: true, ...((await r.json()) as { successful: boolean; ledger: number }) };
    if (r?.status === 404) return { found: false };
    if (attempt === 4) throw new Error('Stellar’s public server is not answering. Try again in a minute.');
    await new Promise((done) => setTimeout(done, 1500 * attempt));
  }
}

/** Compares this page with the ledger, from the visitor's own browser. */
export function Audit({ registry, wasmHash }: { registry: string; wasmHash: string }) {
  const { session } = useSession();
  const task = useTask();
  const [code, setCode] = useState<string>();
  const found = useAnswers();
  const hashes = [...expected.keys()];
  const done = hashes.length > 0 && hashes.every((h) => found.has(h));
  const right = hashes.filter(
    (h) => found.get(h)?.found && found.get(h)!.successful === expected.get(h)!.success,
  ).length;
  const refused = hashes.filter((h) => found.get(h)?.successful === false).length;
  const run = async () => {
    const queue = [...expected.keys()];
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let hash = queue.pop(); hash; hash = queue.pop()) store(hash, await ask(hash));
      }),
    );
    if (session?.config.network === 'testnet')
      setCode(toHex(sha256(new Uint8Array(await session.net.server.getContractWasmByContractId(registry)))));
  };
  return (
    <div className="wrap">
      <TaskButton
        task={task}
        name="audit"
        busyText={`Asking the ledger… ${hashes.filter((h) => found.has(h)).length}`}
        onRun={run}
      >
        Check every transaction on this page
      </TaskButton>
      <p className="mt-3 max-w-[62ch] text-ink-2">
        Your browser asks Stellar&rsquo;s public servers, not ours, and compares the answers with what is written below.
      </p>
      <div role="status" className="mt-4 max-w-3xl">
        {done && !task.busy && !task.error && (
          <Notice tone={right === hashes.length && (!code || code === wasmHash) ? 'good' : 'bad'}>
            {count(right)} of {count(hashes.length)} transactions are on the ledger with the result shown here. The
            contract refused {count(refused)} of them, as it should.
            {code &&
              (code === wasmHash
                ? ' The register runs the code with the hash below.'
                : ` The register runs other code: ${code}.`)}
          </Notice>
        )}
        {task.error && <Notice tone="bad">{task.error}</Notice>}
      </div>
    </div>
  );
}
