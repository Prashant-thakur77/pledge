import type { Metadata } from 'next';
import { PageHead } from '@/components/ui';
import { replay } from '@/lib/results';
import { Walk } from './walk';

export const metadata: Metadata = {
  title: 'Try it', description: 'Sell one invoice twice on the test network and watch the contract refuse the second sale.',
};
export default function Page() {
  return (
    <>
      <PageHead title="Sell one invoice twice">
        <p>You play the seller, two financiers and the buyer. Each button calls the live contract on Stellar&rsquo;s test network. There is no wallet to install and nothing to sign up for, and it takes about a minute.</p>
      </PageHead>
      <Walk recordedRefusal={replay.steps.find((s) => s.outcome === 'AlreadyPledged')?.link} />
    </>
  );
}
