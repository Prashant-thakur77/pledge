'use client';
// The idea in one object. An invoice is a counterfoil: the stub stays in the
// register, the slip goes to the one financier who pays for it. A second
// financier finds nothing left to tear. Each state links to the transaction
// that really happened on testnet.
import { type PointerEvent, useRef, useState } from 'react';
import { Seal, Strip } from './seal';

type Stage = 'whole' | 'torn' | 'refused';
const PULL = 84;

/** A torn edge: small uneven teeth down the left side of the slip. */
const RAGGED = `polygon(${[...Array(25)].map((_, i) => `${i % 2 ? 0 : 5}px ${(i / 24) * 100}%`).join(',')}, 100% 100%, 100% 0)`;

export function Counterfoil({
  id,
  face,
  advance,
  pledged,
  refused,
}: {
  id: string;
  face: string;
  advance: string;
  pledged?: string;
  refused?: string;
}) {
  const [stage, setStage] = useState<Stage>('whole');
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; id: number }>(undefined);
  const groups = id.slice(0, 12).toUpperCase().match(/.{4}/g)!;
  const shortId = `${id.slice(0, 8)}…${id.slice(-4)}`;

  const down = (e: PointerEvent) => {
    if (stage !== 'whole') return;
    drag.current = { x: e.clientX, id: e.pointerId };
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (drag.current) setDx(Math.max(0, Math.min(140, e.clientX - drag.current.x)));
  };
  const up = () => {
    if (!drag.current) return;
    drag.current = undefined;
    setDragging(false);
    if (dx > PULL) setStage('torn');
    setDx(0);
  };

  const torn = stage !== 'whole';
  return (
    <figure className="relative pr-4 sm:pr-8" aria-labelledby="counterfoil-caption">
      <p className="tag mb-4 text-ink!">A recorded run &middot; drag the slip off its stub</p>
      <div className="relative grid grid-cols-[minmax(0,0.42fr)_6px_minmax(0,1fr)] items-stretch">
        {/* The stub */}
        <div className="relative z-0 border border-r-0 border-rule bg-sheet px-3 pt-2 pb-4 sm:px-6 sm:pb-7">
          <Strip id={id} from={0} to={0.3} />
          <div className="h-3 sm:h-5" />
          <p className="tag text-[0.62rem]! sm:text-[0.7rem]!">Stub</p>
          <p className="mt-1 text-[0.8rem] text-ink-2 sm:text-[0.9rem]">Stays in the register</p>
          <a
            href={`/explorer?key=${id}`}
            className="mono link relative z-20 mt-3 block text-[0.64rem]! whitespace-nowrap sm:text-[0.78rem]!"
            title="Look this record up in the explorer"
          >
            {groups[0]} {groups[1]}
            <span className="hidden sm:inline"> {groups[2]}</span>
            <span className="sr-only">, look this invoice up</span>
          </a>
          <div className="mt-6 hidden sm:block">
            <Seal id={id} size={84} />
          </div>
          <div className="mt-4 sm:hidden">
            <Seal id={id} size={44} />
          </div>
          {torn && (
            <p className="stamp absolute bottom-[30%] left-2 z-10 sm:left-4">
              <span className="rubber text-[0.6rem] tracking-[0.06em]! text-taken sm:text-[1rem] sm:tracking-[0.12em]!">
                Pledged
              </span>
            </p>
          )}
          {stage === 'refused' && (
            <p className="stamp absolute bottom-[6%] left-3 z-10 [animation-delay:60ms] sm:left-6">
              <span className="rubber rotate-[4deg]! text-[0.6rem] tracking-[0.06em]! text-red sm:text-[1rem] sm:tracking-[0.12em]!">
                Refused
              </span>
            </p>
          )}
        </div>
        <div className="perf-y border-y border-rule bg-sheet" aria-hidden="true" />
        {/* The slip */}
        <div
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          style={{
            transform: torn
              ? 'translate(clamp(10px, 2.5vw, 24px), 10px) rotate(2deg)'
              : `translateX(${dx}px) rotate(${dx / 60}deg)`,
            clipPath: torn ? RAGGED : undefined,
            transition: dragging ? 'none' : 'transform 260ms cubic-bezier(0.2, 0, 0, 1)',
          }}
          className={`relative z-10 grid touch-pan-y grid-cols-[minmax(0,1fr)] content-start gap-3 border border-l-0 border-rule bg-sheet pt-2 pr-4 pb-4 pl-7 select-none sm:gap-5 sm:pr-7 sm:pb-7 sm:pl-10 ${stage === 'whole' ? 'nudge cursor-grab active:cursor-grabbing' : ''} ${torn ? 'shadow-[6px_8px_0_-2px_var(--color-rule)]' : ''}`}
        >
          {stage === 'whole' && (
            <span
              aria-hidden="true"
              className="absolute top-1/2 left-1.5 -translate-y-1/2 rotate-180 font-mono text-[0.6rem] tracking-[0.08em] text-ink-2 uppercase [writing-mode:vertical-rl] sm:left-3"
            >
              Tear here
            </span>
          )}
          <Strip id={id} from={0.3} to={1} />
          <div className="flex items-start justify-between gap-3 pt-1 sm:pt-3">
            <div>
              <p className="tag text-[0.62rem]! sm:text-[0.7rem]!">
                Invoice owed &middot; <span className="text-ink">TEST key</span>
              </p>
              <p className="figure mt-2 text-[1.7rem] leading-none font-semibold whitespace-nowrap [font-stretch:110%] sm:text-[2.4rem]">
                {face}
              </p>
              <p className="mt-2 text-[0.85rem] text-ink-2 sm:text-[0.95rem]">
                Tax-authority signature checked by the contract
              </p>
            </div>
            <div className="hidden shrink-0 sm:block">
              <Seal id={id} size={92} engrave />
            </div>
          </div>
          <p className="mono block text-[0.7rem]! text-ink-2 sm:text-[0.78rem]!" title={id}>
            {shortId}
          </p>
          {torn && (
            <p className="text-[0.85rem] font-semibold text-taken sm:text-[0.95rem]">
              With Financier A &middot; {advance} advanced
            </p>
          )}
        </div>
      </div>

      <figcaption id="counterfoil-caption" className="mt-10 grid gap-3" aria-live="polite">
        {stage === 'whole' && (
          <>
            <p className="max-w-[46ch] text-ink-2">
              This is a test invoice on testnet. Financing it tears the slip off; the stub stays in the register.
            </p>
            <div>
              <button type="button" className="btn" onClick={() => setStage('torn')}>
                Financier A finances it
              </button>
            </div>
          </>
        )}
        {stage === 'torn' && (
          <>
            <p className="max-w-[50ch]">
              Financier A took the slip and paid the seller in the same transaction. The stub stays in the register,
              marked pledged.
              {pledged && (
                <>
                  {' '}
                  <a className="link" href={pledged}>
                    See the transaction
                  </a>
                </>
              )}
            </p>
            <div>
              <button type="button" className="btn" onClick={() => setStage('refused')}>
                Financier B tries the same invoice
              </button>
            </div>
          </>
        )}
        {stage === 'refused' && (
          <>
            <p className="max-w-[50ch]">
              <strong className="text-red">Refused.</strong> Another financier already owns this invoice. Financier
              B&rsquo;s money never moved.
              {refused && (
                <>
                  {' '}
                  <a className="link" href={refused}>
                    See the refusal
                  </a>
                </>
              )}
            </p>
            <div>
              <button type="button" className="btn btn-line" onClick={() => setStage('whole')}>
                Put it back
              </button>
            </div>
          </>
        )}
      </figcaption>
    </figure>
  );
}
