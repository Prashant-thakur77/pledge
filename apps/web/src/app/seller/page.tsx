import type { Metadata } from 'next';
import { PageHead } from '@/components/ui';
import { SellerDesk } from './desk';

export const metadata: Metadata = { title: 'Seller', description: 'Register an invoice and offer it to financiers.' };
export default function Page() {
  return (
    <>
      <PageHead title="Get paid for an invoice today">
        <p>Register an invoice, offer it, and receive the advance in USDC. It can only be financed once.</p>
      </PageHead>
      <SellerDesk />
    </>
  );
}
