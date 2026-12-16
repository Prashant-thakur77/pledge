import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Footer, Header } from '@/components/frame';
import { SessionProvider } from '@/lib/session';
import './globals.css';

const description = 'A shared invoice register on Stellar. The contract checks the government’s signature on an invoice and lets one financier take it.';
export const metadata: Metadata = {
  metadataBase: new URL(process.env.PUBLIC_SITE_URL ?? 'http://localhost:3000'),
  title: { default: 'PLEDGE: one invoice, one financier', template: '%s | PLEDGE' },
  description,
  openGraph: { title: 'One invoice, one financier', description, type: 'website', images: ['/og.png'] },
  twitter: { card: 'summary_large_image' },
};
export const viewport: Viewport = { themeColor: '#f1f4ee' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SessionProvider>
          <Header />
          <main id="main" className="min-h-svh">{children}</main>
          <Footer />
        </SessionProvider>
      </body>
    </html>
  );
}
