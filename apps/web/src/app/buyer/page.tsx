import type { Metadata } from 'next';
import { PageHead } from '@/components/ui';
import { BuyerDesk } from './desk';

export const metadata: Metadata = {
  title: 'Buyer',
  description: 'Confirm what you owe and pay whoever owns the invoice.',
};
export default function Page() {
  return (
    <>
      <PageHead title="Pay the right person">
        <p>Confirm what you owe, and pay it here. The contract sends your payment to whoever owns the invoice now.</p>
      </PageHead>
      <BuyerDesk />
    </>
  );
}
