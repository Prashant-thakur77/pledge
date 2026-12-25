'use client';
import { Notice } from '@/components/ui';
import { amount, moment } from '@/lib/format';
import { useApi } from '@/lib/records';

interface Status {
  treasury_usdc: string | null;
  gift_usdc: string | null;
  gifts_today: number | null;
  gifts_per_day: number;
  cover_assets: string | null;
  cover_reserved: string | null;
  vault_assets: string | null;
  synced_at: number | null;
}

const usdc = (units: string | null) => (units === null ? 'not readable now' : `${amount(units)} USDC`);

/** What the live demo has left to give, read from the contracts each time the page asks. */
export function DemoStatus() {
  const { data, error } = useApi<Status>('/api/status', 60);
  if (error && !data)
    return (
      <div className="mt-6">
        <Notice tone="bad">{error}</Notice>
      </div>
    );
  if (!data)
    return (
      <p className="mt-6 text-ink-2" role="status">
        Reading the contracts…
      </p>
    );
  const free =
    data.cover_assets !== null && data.cover_reserved !== null
      ? String(BigInt(data.cover_assets) - BigInt(data.cover_reserved))
      : null;
  const rows: [string, string][] = [
    ['Test USDC left to give', usdc(data.treasury_usdc)],
    [
      'Gifts given today',
      data.gifts_today === null
        ? 'not readable now'
        : `${data.gifts_today} of ${data.gifts_per_day}${data.gift_usdc ? `, ${amount(data.gift_usdc)} USDC each` : ''}`,
    ],
    ['Cover pool capital', usdc(data.cover_assets)],
    ['Cover pool, not yet promised to a cover', usdc(free)],
    ['Vault capital', usdc(data.vault_assets)],
    ['Index last caught up', data.synced_at ? moment(new Date(data.synced_at).toISOString()) : 'not yet'],
  ];
  return (
    <div role="status">
      <dl className="sheet rows mt-6">
        {rows.map(([name, value]) => (
          <div key={name} className="grid gap-x-8 px-5 py-3 md:grid-cols-[16rem_1fr]">
            <dt>{name}</dt>
            <dd className="mono">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
