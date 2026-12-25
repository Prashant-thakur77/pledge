'use client';
// Shown when the frame around the pages broke, so it uses nothing from the site but its colours.
import './globals.css';

export default function Broken({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <main className="wrap py-24">
          <h1 className="max-w-[14ch]">This page broke</h1>
          <p className="mt-6 max-w-[48ch] text-lg text-ink-2">
            Nothing was lost: every invoice and every payment is in the contract, not on this page.
          </p>
          <button type="button" className="btn mt-8" onClick={reset}>
            Load it again
          </button>
        </main>
      </body>
    </html>
  );
}
