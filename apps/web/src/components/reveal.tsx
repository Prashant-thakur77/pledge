'use client';
import { type ReactNode, useEffect, useRef, useState } from 'react';

/** Marks a block once when it first comes into view; the CSS draws its rule and lifts its text. */
export function Reveal({
  children,
  className = '',
  as: Tag = 'div',
  ...rest
}: {
  children: ReactNode;
  className?: string;
  as?: 'div' | 'section';
  id?: string;
  'aria-labelledby'?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -12% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return (
    <Tag ref={ref as never} className={`${className} ${seen ? 'reveal' : ''}`} {...rest}>
      {children}
    </Tag>
  );
}

/** A section's opening: its label on a ruled line, then the heading. */
export function SectionHead({
  tag,
  id,
  children,
  className = 'max-w-[20ch]',
}: {
  tag: string;
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div>
      <div className="flex items-center gap-4">
        <span className="tag shrink-0">{tag}</span>
        <span className="rule-draw flex-1 text-rule" aria-hidden="true" />
      </div>
      <h2 id={id} className={`mt-5 ${className}`}>
        {children}
      </h2>
    </div>
  );
}
