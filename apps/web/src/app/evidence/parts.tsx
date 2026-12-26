// The pieces that every section of the evidence page is made of.
import type { ReactNode } from 'react';
import { day } from '@/lib/format';

export const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="link wrap-anywhere" href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
);

export function Table({ label, head, rows }: { label: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <>
      {head.length > 3 && (
        <p className="mt-6 -mb-3 text-[0.9rem] text-ink-2 sm:hidden" aria-hidden="true">
          Swipe the table sideways for the rest &rarr;
        </p>
      )}
      <div className="sheet scrolls mt-6 overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
        <table className={`w-full text-left ${head.length > 3 ? 'min-w-xl' : 'min-w-md'}`}>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col" className="head border-b border-rule px-3 py-3 md:px-5">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="rows">
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className={`px-3 py-3 align-top md:px-5 ${j > 0 ? 'figure' : ''}`}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const Repeat = ({ command }: { command: string }) => (
  <p className="mt-4 text-ink-2">
    Repeat it: <code className="mono text-ink">{command}</code>
    {command.includes(' local') && ', while pnpm demo runs'}
  </p>
);

export const Section = ({
  id,
  title,
  command,
  children,
}: {
  id: string;
  title: string;
  command?: string;
  children: ReactNode;
}) => (
  <section id={id} aria-labelledby={`${id}-title`} className="wrap pt-20">
    <h2 id={`${id}-title`}>{title}</h2>
    {children}
    {command && <Repeat command={command} />}
  </section>
);

/** A section that shows only its title until somebody opens it, or follows a link to it. */
export const Folded = ({
  id,
  title,
  command,
  children,
}: {
  id: string;
  title: string;
  command?: string;
  children: ReactNode;
}) => (
  <details id={id} className="fold scroll-mt-28">
    <summary>
      <h3>{title}</h3>
    </summary>
    {children}
    {command && <Repeat command={command} />}
  </details>
);

export const In = ({ to, children }: { to: string; children: ReactNode }) => (
  <a className="link" href={to}>
    {children}
  </a>
);

export const minute = (iso: string) => `${day(Date.parse(iso) / 1000)}, ${iso.slice(11, 16)} UTC`;
