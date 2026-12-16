import type { Metadata } from 'next';
import { PageHead } from '@/components/ui';
import { FactorDesk } from './desk';

export const metadata: Metadata = { title: 'Financier', description: 'Check an invoice, take it and pay the advance in one transaction.' };
export default function Page() {
  return (
    <>
      <PageHead title="Check it, take it, pay once"><p>Taking an invoice and paying the advance is one transaction. If anyone else has it, your money does not move.</p></PageHead>
      <FactorDesk />
    </>
  );
}
