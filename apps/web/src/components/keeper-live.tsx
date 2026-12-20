'use client';
import { Id } from '@/components/ui';
import { count, moment } from '@/lib/format';
import { useApi } from '@/lib/records';
import { useSession } from '@/lib/session';

/** Live: how many financed invoices on the site the passport has read, and the latest reading. */
export function KeeperLive() {
  const { session } = useSession();
  const { data } = useApi<{ watched: number; read: number; latest: { key: string; at: string; tx: string }[] }>(
    session?.config.passport ? '/api/passport' : undefined, 60);
  if (!data || data.watched === 0) return null;
  const last = data.latest[0];
  return (
    <p className="mt-4 max-w-[48ch] text-[0.95rem]" role="status">
      <span className="tag mr-2">Live</span>
      The passport has read {count(data.read)} of the {count(data.watched)} invoices financed on this site, outside the load tests.
      {last && <> Latest reading {moment(last.at)}, in <Id value={last.tx} kind="tx" />.</>}
    </p>
  );
}
