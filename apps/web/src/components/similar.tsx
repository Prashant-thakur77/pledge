import { Status } from '@pledge/sdk';
import Link from 'next/link';
import { LEVELS, STATUSES, short } from '@/lib/format';
import type { Similar } from '@/lib/records';

/** A hint for the financier. The contract does not act on it, because honest sellers have such pairs too. */
export function SimilarInvoices({ list }: { list: Similar[] }) {
  if (!list.length) return null;
  return (
    <div className="border-l-4 border-taken bg-taken-wash px-4 py-3 text-[0.95rem]">
      <p className="font-medium">Ask the seller about this first. It may be one sale with two invoices.</p>
      <ul className="mt-1">
        {list.map((s) => (
          <li key={s.key}>
            {s.why === 'same_buyer_and_day'
              ? 'Same buyer, amount and day'
              : `Same amount at level ${s.level}, ${LEVELS[s.level]?.name.toLowerCase()}`}
            :{' '}
            <Link className="link" href={`/explorer?key=${s.key}`}>
              <span className="mono">{short(s.key, 8)}</span>
            </Link>
            , {s.status === Status.Registered ? 'not financed' : STATUSES[s.status]?.toLowerCase()}
          </li>
        ))}
      </ul>
    </div>
  );
}
