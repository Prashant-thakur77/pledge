import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHead } from '@/components/ui';
import { Letter } from './letter';

export const metadata: Metadata = {
  title: 'Write to the buyer',
  description:
    'A letter that tells the buyer who holds the invoice now, how to pay it, and how to check that the letter is true.',
};
export default function Page() {
  return (
    <>
      <div className="print:hidden">
        <PageHead title="Write to the buyer">
          <p>
            You hold an invoice, and its buyer may still pay the seller. This letter says who holds it now, where to
            pay, and how the buyer can check that without trusting you.
          </p>
        </PageHead>
      </div>
      <Suspense>
        <Letter />
      </Suspense>
    </>
  );
}
