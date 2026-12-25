'use client';
// A guilloche seal engraved from a record key, the way security paper carries a
// rosette. Every character of the key feeds the pattern, so one changed
// character draws a different seal. Drawn on a canvas in the element's text colour.
import { useEffect, useRef } from 'react';

/** xorshift32 seeded with an FNV-1a fold of the whole key. */
export function seeded(key: string) {
  let h = 2166136261 >>> 0;
  for (const ch of key) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  if (h === 0) h = 1;
  return () => {
    h ^= h << 13;
    h >>>= 0;
    h ^= h >>> 17;
    h ^= h << 5;
    h >>>= 0;
    return h / 4294967296;
  };
}

interface Band {
  r0: number;
  amp: number;
  n: number;
  m: number;
  lines: number;
  spread: number;
  phase: number;
  width: number;
}

/** The bands of one seal, in units of the seal's radius. */
export function bands(key: string): Band[] {
  const rnd = seeded(key);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const n1 = pick([18, 20, 24, 26, 28, 30, 32, 36]);
  const n2 = n1 + pick([2, 4, 6]);
  const out: Band[] = [];
  for (const sign of [1, -1]) {
    out.push({
      r0: 0.78,
      amp: 0.07 + rnd() * 0.035,
      n: n1,
      m: Math.floor(rnd() * 5) + 3,
      lines: 8,
      spread: sign * (0.2 + rnd() * 0.1),
      phase: rnd() * 6 + (sign < 0 ? 3 : 0),
      width: 0.5,
    });
  }
  out.push({
    r0: 0.5,
    amp: 0.09 + rnd() * 0.027,
    n: Math.round(n2 / 2),
    m: Math.floor(rnd() * 4) + 2,
    lines: 6,
    spread: 0.3,
    phase: rnd() * 6,
    width: 0.45,
  });
  out.push({ r0: 0.24, amp: 0.05, n: Math.round(n1 / 3), m: 2, lines: 4, spread: 0.5, phase: rnd() * 6, width: 0.45 });
  return out;
}

const STEPS = 420;

function draw(ctx: CanvasRenderingContext2D, key: string, px: number, ink: string, upto: number) {
  const c = px / 2,
    R = c - px * 0.02;
  ctx.clearRect(0, 0, px, px);
  ctx.strokeStyle = ink;
  const scale = px / 300;
  const end = Math.max(1, Math.round(STEPS * upto));
  for (const b of bands(key)) {
    ctx.lineWidth = b.width * scale;
    for (let k = 0; k < b.lines; k++) {
      const ph = b.phase + k * b.spread;
      ctx.beginPath();
      for (let i = 0; i <= end; i++) {
        const t = (i / STEPS) * Math.PI * 2;
        const r = R * (b.r0 + b.amp * Math.sin(b.n * t + ph) + b.amp * 0.35 * Math.sin(b.m * t - ph * 0.5));
        const x = c + r * Math.cos(t),
          y = c + r * Math.sin(t);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
  }
  ctx.lineWidth = 1.6 * scale;
  ctx.beginPath();
  ctx.arc(c, c, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * upto);
  ctx.stroke();
  ctx.lineWidth = 0.6 * scale;
  ctx.beginPath();
  ctx.arc(c, c, R - 4 * scale, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * upto);
  ctx.stroke();
}

/**
 * The seal of one record. `engrave` draws it in once, the way a lathe cuts it;
 * people who ask for less motion get it complete.
 */
export function Seal({
  id,
  size = 120,
  engrave = false,
  className = 'text-rose-ink',
  label,
}: {
  id: string;
  size?: number;
  engrave?: boolean;
  className?: string;
  label?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawn = useRef<string>(undefined);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.round(size * ratio);
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const ink = getComputedStyle(canvas).color;
    const still = !engrave || drawn.current !== undefined || matchMedia('(prefers-reduced-motion: reduce)').matches;
    drawn.current = id;
    if (still) {
      draw(ctx, id, px, ink, 1);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 1100);
      draw(ctx, id, px, ink, 1 - (1 - t) ** 3);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [id, size, engrave]);
  return (
    <canvas
      ref={ref}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={`block shrink-0 ${className}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

/** An engraved border strip from the same key: interlaced waves, as along the edge of a cheque. */
export function Strip({
  id,
  from = 0,
  to = 1,
  className = 'text-rose',
}: {
  id: string;
  from?: number;
  to?: number;
  className?: string;
}) {
  const rnd = seeded(`${id}:strip`);
  const f = 14 + Math.floor(rnd() * 10),
    g = 3 + Math.floor(rnd() * 4),
    a = 4 + rnd() * 1.5;
  const W = 1000,
    x0 = from * W,
    x1 = to * W;
  const paths = [...Array(7)].map((_, k) => {
    const ph = k * 0.45 + rnd() * 0.2;
    let d = '';
    for (let x = x0; x <= x1; x += 2) {
      const t = (x / W) * Math.PI * 2;
      const y = 8 + a * Math.sin(f * t + ph) + a * 0.3 * Math.sin(g * t - ph);
      d += `${d ? 'L' : 'M'}${x.toFixed(0)} ${y.toFixed(2)}`;
    }
    return d;
  });
  return (
    <svg
      viewBox={`${x0} 0 ${x1 - x0} 16`}
      preserveAspectRatio="none"
      className={`block h-4 w-full ${className}`}
      aria-hidden="true"
    >
      {paths.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth="0.7" vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}
