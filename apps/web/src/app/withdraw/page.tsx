import type { Metadata } from 'next';
import { Mock, PageHead } from '@/components/ui';
import { Withdraw } from './withdraw';

export const metadata: Metadata = {
  title: 'Withdraw',
  description: 'Send USDC to a bank through a public test anchor.',
};
export default function Page() {
  return (
    <>
      <PageHead title="From USDC to a bank account">
        <p>An anchor takes your USDC and pays out local money. This page uses Stellar&rsquo;s public test anchor.</p>
        <p className="mt-3">
          <Mock>TEST ANCHOR</Mock> No real money leaves, and no bank is contacted.
        </p>
      </PageHead>
      <Withdraw />
    </>
  );
}
