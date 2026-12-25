import { TxLink } from '@/components/audit';
import { count } from '@/lib/format';
import { race } from '@/lib/results';

/** The race whose payments arrived closest together. */
export const closest = [...race.runs].sort(
  (a, b) => a.ledgers.length - b.ledgers.length || a.sent_within_ms - b.sent_within_ms,
)[0]!;
const seconds = (ms: number) => (ms / 1000).toFixed(1);

/** Every payment of one race, in the order in which the ledger took them. */
export function Race() {
  return (
    <figure>
      <ol
        className="grid grid-cols-2 gap-px border border-rule bg-rule sm:grid-cols-4 lg:grid-cols-5"
        aria-label="The payments in the order in which the ledger took them"
      >
        {closest.entries.map((e, i) => {
          const won = e.outcome === 'PLEDGED';
          return (
            <li key={e.hash} className={`px-4 py-3.5 ${won ? 'bg-taken-wash' : 'bg-sheet'}`}>
              <p className="flex flex-col text-[0.85rem] text-ink-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-2">
                <span>Lender {i + 1}</span>
                <TxLink hash={e.hash} refused={!won} />
              </p>
              <p
                className={`race-stamp mt-1 font-semibold ${won ? 'text-taken' : 'text-red'}`}
                style={{ animationDelay: `${250 + i * 55}ms` }}
              >
                {won ? `Paid ${closest.advance_usdc.toFixed(2)} USDC` : 'Refused'}
              </p>
            </li>
          );
        })}
      </ol>
      <figcaption className="mt-3 max-w-[72ch] text-[0.95rem] text-ink-2">
        A recording from testnet, with a synthetic invoice and a TEST key. All {closest.lenders} payments were sent
        within {seconds(closest.sent_within_ms)} seconds and{' '}
        {closest.ledgers.length === 1
          ? `are in ledger ${count(closest.ledgers[0]!)}`
          : `are in ledgers ${closest.ledgers.map(count).join(' and ')}`}
        .
      </figcaption>
    </figure>
  );
}
