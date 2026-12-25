'use client';
import { useState } from 'react';
import { bps, exact, price, type RateRules } from '@/lib/cover-math';
import { parseAmount } from '@/lib/format';

const STEPS = 12;

function Counter({ label, value, set, max }: { label: string; value: number; set: (n: number) => void; max: number }) {
  return (
    <div className="field">
      <span id={`${label}-label`}>{label}</span>
      <div className="flex items-center gap-2" role="group" aria-labelledby={`${label}-label`}>
        <button
          type="button"
          className="btn btn-line min-h-11 min-w-11 px-0!"
          aria-label={`${label}: one fewer`}
          disabled={value === 0}
          onClick={() => set(value - 1)}
        >
          &minus;
        </button>
        <output className="figure w-10 text-center text-[1.3rem]" aria-live="polite">
          {value}
        </output>
        <button
          type="button"
          className="btn btn-line min-h-11 min-w-11 px-0!"
          aria-label={`${label}: one more`}
          disabled={value === max}
          onClick={() => set(value + 1)}
        >
          +
        </button>
      </div>
    </div>
  );
}

/** The cover pool's price worked out in front of the reader, with the contract's integer steps. */
export function PremiumMath({
  rules,
  recorded,
}: {
  rules: RateRules;
  recorded: { advance: string; paid_by_due: number };
}) {
  const [text, setText] = useState(recorded.advance);
  const [onTime, setOnTime] = useState(recorded.paid_by_due);
  const [late, setLate] = useState(0);
  const advance = parseAmount(text, 7);
  const h = { paid_by_due: onTime, overdue: late };
  const q = advance ? price(rules, advance, 0n, h) : undefined;
  const fresh = advance ? price(rules, advance, 0n, { paid_by_due: 0, overdue: 0 }) : undefined;
  const roundedUp = q ? (q.covered * BigInt(q.rate)) % 10_000n !== 0n : false;
  const atRecorded = text === recorded.advance && onTime === recorded.paid_by_due && late === 0;
  const bars = Array.from(
    { length: STEPS + 1 },
    (_, k) => price(rules, 1n, 0n, { paid_by_due: k, overdue: late }).rate,
  );
  const top = rules.max_rate_bps;
  return (
    <div className="sheet mt-10 grid gap-8 p-6 sm:p-8 lg:grid-cols-[0.8fr_1.2fr]">
      <div className="grid content-start gap-5">
        <label className="field">
          <span>Advance not yet paid back, in USDC</span>
          <input
            className="input figure w-44!"
            inputMode="decimal"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <Counter label="Paid by the due date" value={onTime} set={setOnTime} max={30} />
        <Counter label="Seen overdue" value={late} set={setLate} max={10} />
        {atRecorded ? (
          <p className="text-[0.95rem] text-ink-2">These are the recorded run&rsquo;s numbers.</p>
        ) : (
          <button
            type="button"
            className="link min-h-11 justify-self-start"
            onClick={() => {
              setText(recorded.advance);
              setOnTime(recorded.paid_by_due);
              setLate(0);
            }}
          >
            Back to the recorded run
          </button>
        )}
      </div>
      <div className="min-w-0">
        {!q ? (
          <p role="alert" className="text-red">
            Type an amount, such as 9.99.
          </p>
        ) : (
          <ol className="mono grid gap-4 text-[0.9rem] leading-relaxed" aria-live="polite">
            <li>
              <span className="tag block">Rate</span>
              {bps(rules.base_rate_bps)} &minus; {onTime} &times; {bps(rules.on_time_credit_bps)} + {late} &times;{' '}
              {bps(rules.late_charge_bps)} = <strong>{bps(q.raw)}</strong>
              {q.raw !== q.rate && (
                <>
                  , {q.raw < q.rate ? 'raised to the floor' : 'lowered to the ceiling'} of{' '}
                  <strong>{bps(q.rate)}</strong>
                </>
              )}
            </li>
            <li>
              <span className="tag block">Cover</span>
              {bps(rules.cover_bps)} &times; {exact(advance!)} = <strong>{exact(q.covered)} USDC</strong>
            </li>
            <li>
              <span className="tag block">Premium</span>
              {exact(q.covered)} &times; {bps(q.rate)} = <strong>{exact(q.premium)} USDC</strong>
              {roundedUp && (
                <span className="text-ink-2">, rounded up to the last unit so the pool never charges too little</span>
              )}
            </li>
            {late > 0 && (
              <li className="text-ink-2">
                This is the price once the late {late === 1 ? 'invoice is' : 'invoices are'} paid. Until then the pool
                sells no cover on this buyer.
              </li>
            )}
            {fresh && fresh.premium !== q.premium && (
              <li className="text-ink-2">
                A buyer with no record pays {exact(fresh.premium)} USDC, so this record{' '}
                {fresh.premium > q.premium ? 'saves' : 'costs'}{' '}
                {exact(fresh.premium > q.premium ? fresh.premium - q.premium : q.premium - fresh.premium)} USDC.
              </li>
            )}
          </ol>
        )}
        <figure className="mt-6">
          <svg
            viewBox="0 0 330 120"
            className="w-full"
            role="img"
            aria-label={`The rate for 0 to ${STEPS} invoices paid by the due date, with ${late} late: from ${bps(bars[0]!)} down to ${bps(bars[STEPS]!)}.`}
          >
            <line x1="0" y1="100" x2="330" y2="100" stroke="currentColor" strokeWidth="1" />
            <line
              x1="0"
              y1={100 - (rules.base_rate_bps / top) * 90}
              x2="330"
              y2={100 - (rules.base_rate_bps / top) * 90}
              stroke="currentColor"
              strokeWidth="0.6"
              strokeDasharray="3 3"
            />
            {bars.map((rate, k) => {
              const height = (rate / top) * 90;
              return (
                <rect
                  key={k}
                  x={k * 25 + 4}
                  y={100 - height}
                  width="18"
                  height={height}
                  className={k === Math.min(onTime, STEPS) ? 'fill-rose-ink' : 'fill-rule'}
                />
              );
            })}
            <text
              x="328"
              y={96 - (rules.base_rate_bps / top) * 90}
              textAnchor="end"
              className="fill-ink text-[8px]"
              stroke="var(--color-sheet)"
              strokeWidth="3"
              paintOrder="stroke"
            >
              a new buyer, {bps(rules.base_rate_bps)}
            </text>
            {bars.map((_, k) => (
              <text key={k} x={k * 25 + 13} y="115" textAnchor="middle" className="fill-ink-2 text-[9px]">
                {k}
              </text>
            ))}
          </svg>
          <figcaption className="mt-1 text-[0.85rem] text-ink-2">
            The rate for each number of invoices paid by the due date, with the late ones set above. It stops at{' '}
            {bps(rules.min_rate_bps)} and {bps(rules.max_rate_bps)}.
          </figcaption>
        </figure>
      </div>
    </div>
  );
}
