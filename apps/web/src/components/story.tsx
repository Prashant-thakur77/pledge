import type { ReactNode } from 'react';
import { Seal } from './seal';

/** The opening of a story page: its label, its title, one plain sentence, and its own seal. */
export function StoryHead({
  tag,
  title,
  seal,
  ink,
  children,
}: {
  tag: string;
  title: string;
  seal: string;
  ink: string;
  children: ReactNode;
}) {
  return (
    <header className="wrap grid items-end gap-10 pt-14 pb-16 md:grid-cols-[1fr_auto] md:pt-24">
      <div>
        <p className="tag">{tag}</p>
        <h1 className="display mt-5 max-w-[13ch]">{title}</h1>
        <div className="lead mt-7 max-w-[46ch] text-ink-2">{children}</div>
      </div>
      <div className="hidden md:block">
        <Seal id={seal} size={220} engrave className={ink} />
      </div>
    </header>
  );
}
