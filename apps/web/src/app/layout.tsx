import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { preload } from 'react-dom';
import { Footer, Header, TestnetLabel } from '@/components/frame';
import { SessionProvider } from '@/lib/session';
import archivo from '@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2';
import martian from '@fontsource-variable/martian-mono/files/martian-mono-latin-wght-normal.woff2';
import bodoni from '@fontsource-variable/bodoni-moda/files/bodoni-moda-latin-opsz-normal.woff2';
import './globals.css';

const description = 'A shared invoice register on Stellar. The contract checks the government’s signature on an invoice and lets one financier take it.';
export const metadata: Metadata = {
  metadataBase: new URL(process.env.PUBLIC_SITE_URL ?? 'http://localhost:3000'),
  title: { default: 'PLEDGE: one invoice, one financier', template: '%s | PLEDGE' },
  description,
  openGraph: { title: 'One invoice, one financier', description, type: 'website', images: ['/og.png'] },
  twitter: { card: 'summary_large_image' },
};
export const viewport: Viewport = { themeColor: '#f6f2ea' };

export default function Layout({ children }: { children: ReactNode }) {
  // The headings move if their font arrives after the first paint.
  for (const font of [archivo, martian, bodoni]) preload(font, { as: 'font', type: 'font/woff2', crossOrigin: '' });
  return (
    <html lang="en">
      <body>
        <SessionProvider>
          <Header />
          <main id="main" className="min-h-svh">{children}</main>
          <Footer />
          <TestnetLabel />
        </SessionProvider>
      </body>
    </html>
  );
}
