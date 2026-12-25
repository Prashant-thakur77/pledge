'use client';
// The numbered steps of a guided page. One step is open at a time, and each keeps the transactions it sent.
import { type ReactNode, useState } from 'react';
import { Failed, Id, Spinner, TaskButton, useTask } from './ui';

interface Line { text: string; hash?: string; over?: true }

export interface Step<P extends string> {
  part: P; who: string; title: string; about: ReactNode;
  button: string; busy: string; run: () => Promise<void>;
  /** What the step found, shown under its transactions. */
  result?: ReactNode;
}

/** Which steps are done and what they said. */
export function useSteps<P extends string>() {
  const task = useTask();
  const [done, setDone] = useState<P[]>([]);
  const [lines, setLines] = useState<Partial<Record<P, Line[]>>>({});
  const [seconds, setSeconds] = useState(0);

  const change = (part: P, how: (now: Line[]) => Line[]) => setLines((all) => ({ ...all, [part]: how(all[part] ?? []) }));
  return {
    task, done, lines, seconds,
    transactions: Object.values<Line[] | undefined>(lines).flat().filter((l) => l?.hash).length,
    next: (steps: Step<P>[]) => steps.find((s) => !done.includes(s.part))?.part,

    /** Says what the step is doing now. */
    say: (part: P, text: string) => change(part, (now) => [...now, { text }]),
    /** Replaces the last line with what was done and its transaction. */
    sent: (part: P, text: string, hash: string | undefined) => change(part, (now) => [...now.slice(0, -1), hash ? { text, hash } : { text, over: true }]),
    /** The same for a step that sends nothing to the network: it stays only while the visitor waits. */
    did: (part: P, text: string) => change(part, (now) => [...now.slice(0, -1), { text, over: true }]),

    /** Wraps the work of a step: starts it with a clean slate, times it and closes it if nothing failed. */
    step: (part: P, work: () => Promise<void>) => async () => {
      const start = performance.now();
      change(part, () => []);
      await work();
      // What was only a wait is not worth reading afterwards.
      change(part, (now) => now.filter((l) => l.hash));
      setSeconds((n) => n + (performance.now() - start) / 1000);
      setDone((d) => [...d, part]);
    },
    reset: () => { setDone([]); setLines({}); setSeconds(0); },
  };
}

/** `ready` is false until the network has answered. The steps are on the page before that. `waiting` says why they cannot start at all. */
export function StepList<P extends string>({ steps, of: { task, done, lines, next }, ready, waiting }: {
  steps: Step<P>[]; of: ReturnType<typeof useSteps<P>>; ready: boolean; waiting?: string;
}) {
  const now = next(steps);
  return (
    <ol className="sheet rows">
      {steps.map(({ part, who, title, about, button, busy, run, result }, i) => {
        const open = part === now;
        const over = done.includes(part);
        const said = lines[part] ?? [];
        return (
          <li key={part} aria-current={open ? 'step' : undefined} className="grid gap-x-6 gap-y-2 px-5 py-6 sm:grid-cols-[7rem_1fr]">
            <p className={`pt-0.5 ${open || over ? 'font-semibold' : 'text-ink-2'}`}>{i + 1}. {who}</p>
            <div className="min-w-0">
              <h2 className={`font-sans! text-[1.25rem]! leading-snug! ${open || over ? 'font-semibold!' : 'font-normal! text-ink-2'}`}>{title}</h2>
              <p className="mt-1 max-w-[56ch] text-ink-2">{about}</p>
              {said.length > 0 && (
                <ul className="mt-4 grid gap-1.5 text-[0.95rem]" aria-live="polite">
                  {said.map((l, n) => (
                    <li key={l.text} className="flex flex-wrap items-baseline gap-x-3">
                      <span>{!l.hash && open && task.busy && n === said.length - 1 && <span className="mr-2 inline-block align-[-2px]"><Spinner /></span>}{l.text}{l.hash || l.over ? '.' : ''}</span>
                      {l.hash && <Id value={l.hash} kind="tx" />}
                    </li>
                  ))}
                </ul>
              )}
              {result}
              {open && <div className="mt-5"><TaskButton task={task} name={part} busyText={busy} disabled={!ready} onRun={run}>{ready ? button : waiting ?? <><Spinner />Connecting…</>}</TaskButton></div>}
              {open && task.error && <div className="mt-4"><Failed task={task} /></div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
