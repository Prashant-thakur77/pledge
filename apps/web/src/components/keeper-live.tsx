'use client';
import { Id } from '@/components/ui';
import { count, moment } from '@/lib/format';
import { useApi } from '@/lib/records';
import { useSession } from '@/lib/session';

/** Live: how many invoices the service has shown the passport, and the latest reading. It is a count, not a share: some are still in the queue. */
export function KeeperLive() {
  const { session } = useSession();
  const { data } = useApi<{ watched: number; read: number; latest: { key: string; at: string; tx: string }[] }>(
    session?.config.passport ? '/api/passport' : undefined,
    60,
  );
  if (!data || data.read === 0) return null;
  const last = data.latest[0];
  return (
    <p className="mt-4 max-w-[48ch] text-[0.95rem]" role="status">
      <span className="tag mr-2">Live</span>
      The service has shown the passport {count(data.read)} financed invoice{data.read === 1 ? '' : 's'} so far. It
      reads the newest ones first, a few every five minutes, and leaves out the load tests.
      {last && (
        <>
          {' '}
          Latest reading {moment(last.at)}, in <Id value={last.tx} kind="tx" />.
        </>
      )}
    </p>
  );
}
