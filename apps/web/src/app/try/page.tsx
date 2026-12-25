import type { Metadata } from 'next';
import { PageHead } from '@/components/ui';
import { replay } from '@/lib/results';
import { Walk } from './walk';

export const metadata: Metadata = {
  title: 'One invoice, start to finish',
  description:
    'Play the seller, two financiers and the buyer of one invoice on the test network. The contract refuses the second sale.',
};
export default function Page() {
  return (
    <>
      <PageHead title="One invoice, start to finish">
        <p>
          You play the seller, two financiers and the buyer. Each button calls the live contract on Stellar&rsquo;s test
          network. There is no wallet to install and nothing to sign up for, and it takes about a minute.
        </p>
      </PageHead>
      <Walk recordedRefusal={replay.steps.find((s) => s.outcome === 'AlreadyPledged')?.link} />
    </>
  );
}
