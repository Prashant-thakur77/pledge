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

export function Counterfoil({ id, face, advance, pledged, refused }: {
  id: string; face: string; advance: string; pledged?: string; refused?: string;
}) {
  const [stage, setStage] = useState<Stage>('whole');
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; id: number }>(undefined);
  const grouped = id.slice(0, 16).toUpperCase().match(/.{4}/g)!.join(' ');

  const down = (e: PointerEvent) => {
    if (stage !== 'whole') return;
    drag.current = { x: e.clientX, id: e.pointerId };
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => { if (drag.current) setDx(Math.max(0, Math.min(140, e.clientX - drag.current.x))); };
  const up = () => {
    if (!drag.current) return;
    drag.current = undefined;
    setDragging(false);
    if (dx > PULL) setStage('torn');
    setDx(0);
  };

  const torn = stage !== 'whole';
  return (
    <figure className="relative" aria-labelledby="counterfoil-caption">
      <div className="relative grid grid-cols-[minmax(0,0.42fr)_6px_minmax(0,1fr)] items-stretch">
        {/* The stub */}
        <div className="relative z-0 border border-r-0 border-rule bg-sheet px-3 pt-2 pb-4 sm:px-6 sm:pb-7">
          <Strip id={id} from={0} to={0.3} />
          <div className="h-3 sm:h-5" />
          <p className="tag text-[0.62rem]! sm:text-[0.7rem]!">Stub</p>
          <p className="mt-1 text-[0.8rem] text-ink-2 sm:text-[0.9rem]">Stays in the register</p>
          <a href={`/explorer?key=${id}`} className="mono link relative z-20 mt-3 block text-[0.7rem]! break-all sm:text-[0.78rem]!" title="Look this record up in the explorer">{grouped}<span className="sr-only">, look this invoice up</span></a>
          <div className="mt-6 hidden sm:block"><Seal id={id} size={84} /></div>
          <div className="mt-4 sm:hidden"><Seal id={id} size={44} /></div>
          {torn && (
            <p className="stamp absolute top-[42%] left-2 z-10 sm:left-4">
              <span className="rubber text-[0.78rem] text-taken sm:text-[1rem]">Pledged</span>
            </p>
          )}
          {stage === 'refused' && (
            <p className="stamp absolute top-[66%] left-3 z-10 [animation-delay:60ms] sm:left-6">
              <span className="rubber rotate-[4deg]! text-[0.78rem] text-red sm:text-[1rem]">Refused</span>
            </p>
          )}
        </div>
        <div className="perf-y border-y border-rule bg-sheet" aria-hidden="true" />
        {/* The slip */}
        <div
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          style={{
            transform: torn ? 'translate(clamp(14px, 4vw, 40px), 18px) rotate(3.5deg)' : `translateX(${dx}px) rotate(${dx / 60}deg)`,
            clipPath: torn ? RAGGED : undefined,
            transition: dragging ? 'none' : 'transform 650ms var(--ease-pull)',
          }}
          className={`relative z-10 grid touch-pan-y content-start gap-3 border border-l-0 border-rule bg-sheet px-4 pt-2 pb-4 select-none sm:gap-5 sm:px-7 sm:pb-7 ${stage === 'whole' ? 'cursor-grab active:cursor-grabbing' : ''} ${torn ? 'shadow-[6px_8px_0_-2px_var(--color-rule)]' : ''}`}>
          <Strip id={id} from={0.3} to={1} />
          <div className="flex items-start justify-between gap-3 pt-1 sm:pt-3">
            <div>
              <p className="tag text-[0.62rem]! sm:text-[0.7rem]!">Invoice &middot; TEST key</p>
              <p className="figure mt-2 text-[1.7rem] leading-none font-semibold whitespace-nowrap [font-stretch:110%] sm:text-[2.8rem]">{face}</p>
              <p className="mt-2 text-[0.85rem] text-ink-2 sm:text-[0.95rem]">L3 &middot; signature checked by the contract</p>
            </div>
            <div className="hidden sm:block"><Seal id={id} size={128} engrave /></div>
          </div>
          <p className="mono block text-[0.66rem]! break-all text-ink-2 sm:text-[0.74rem]!">{id}</p>
          {torn && <p className="text-[0.85rem] font-semibold text-taken sm:text-[0.95rem]">With Factor A &middot; {advance} advanced</p>}
        </div>
      </div>

      <figcaption id="counterfoil-caption" className="mt-10 grid gap-3" aria-live="polite">
        {stage === 'whole' && <>
          <p className="max-w-[46ch] text-ink-2">Drag the slip off its stub to finance this invoice, or press the button.</p>
          <div><button type="button" className="btn" onClick={() => setStage('torn')}>Factor A finances it</button></div>
        </>}
        {stage === 'torn' && <>
          <p className="max-w-[50ch]">Factor A took the slip and paid the seller in the same transaction. The stub stays in the register, marked pledged.
            {pledged && <> <a className="link" href={pledged}>See the transaction</a></>}</p>
          <div><button type="button" className="btn" onClick={() => setStage('refused')}>Factor B tries the same invoice</button></div>
        </>}
        {stage === 'refused' && <>
          <p className="max-w-[50ch]"><strong className="text-red">Refused.</strong> Another financier already owns this invoice. Factor B&rsquo;s money never moved.
            {refused && <> <a className="link" href={refused}>See the refusal</a></>}</p>
          <div><button type="button" className="btn btn-line" onClick={() => setStage('whole')}>Put it back</button></div>
        </>}
      </figcaption>
    </figure>
  );
}
