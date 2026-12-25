import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHead } from '@/components/ui';
import { Explorer } from './explorer';

export const metadata: Metadata = {
  title: 'Explorer',
  description: 'Look up any invoice in the register and see who holds it.',
};
export default function Page() {
  return (
    <>
      <PageHead title="Is this invoice taken?">
        <p>
          Search by register key, Indian IRN, signed QR text or Brazilian access key. Document numbers are hashed in
          your browser and never sent.
        </p>
      </PageHead>
      <Suspense>
        <Explorer />
      </Suspense>
    </>
  );
}
