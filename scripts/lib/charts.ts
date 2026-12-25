// Draws the README's charts as SVG from eval/results. scripts/readme-numbers.ts writes them, and its --check
// fails when a chart no longer matches the results, the same as for the numbers in the text.

const C = {
  sheet: '#fdfbf6',
  rule: '#ddd3c3',
  ink: '#211a16',
  ink2: '#62584d',
  teal: '#2f6372',
  red: '#b0141f',
  rose: '#8e3a5c',
};
const FONT = `font-family="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pct = (x: number) => `${Number(x.toFixed(1))}%`;
/** A column heading on at most two lines: split after a comma or colon, otherwise at the space nearest the middle. */
function wrap(name: string): [string, string?] {
  const at = name.search(/[,:] /);
  if (at > 0) return [name.slice(0, at + (name[at] === ':' ? 1 : 0)), name.slice(at + 2)];
  if (name.length <= 14) return [name];
  const spaces = [...name.matchAll(/ /g)].map((m) => m.index!);
  const mid = spaces.reduce((a, b) => (Math.abs(b - name.length / 2) < Math.abs(a - name.length / 2) ? b : a));
  return [name.slice(0, mid), name.slice(mid + 1)];
}

function frame(width: number, height: number, title: string, note: string, body: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">
<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${C.sheet}" stroke="${C.rule}"/>
<text x="24" y="38" ${FONT} font-size="18" font-weight="600" fill="${C.ink}">${esc(title)}</text>
${body}
<text x="24" y="${height - 18}" ${FONT} font-size="12" fill="${C.ink2}">${esc(note)}</text>
</svg>
`;
}

export interface System {
  id: string;
  name: string;
  caught: number;
  stopped: number;
  ours: boolean;
}

/** Two bars a system: the share of fraud it caught, and the share of honest requests it stopped. */
export function tradeoff(systems: System[], title: string, note: string) {
  const left = 250,
    scale = 520,
    row = 58,
    top = 92;
  const height = top + systems.length * row + 40;
  const legend = `<rect x="${left}" y="56" width="12" height="12" fill="${C.teal}"/><text x="${left + 18}" y="66" ${FONT} font-size="13" fill="${C.ink}">Fraud caught (higher is better)</text>
<rect x="${left + 230}" y="56" width="12" height="12" fill="${C.red}"/><text x="${left + 248}" y="66" ${FONT} font-size="13" fill="${C.ink}">Honest requests stopped (lower is better)</text>`;
  const rows = systems
    .map((s, i) => {
      const y = top + i * row;
      const bar = (
        v: number,
        dy: number,
        fill: string,
      ) => `<rect x="${left}" y="${y + dy}" width="${Math.max(1, (v / 100) * scale).toFixed(1)}" height="18" fill="${fill}"/>
<text x="${left + Math.max(1, (v / 100) * scale) + 6}" y="${y + dy + 14}" ${FONT} font-size="13" fill="${C.ink}">${pct(v)}</text>`;
      return `<text x="${left - 12}" y="${y + 24}" ${FONT} font-size="14" text-anchor="end" font-weight="${s.ours ? 700 : 400}" fill="${s.ours ? C.rose : C.ink}">${esc(s.name)}</text>
${bar(s.caught, 0, C.teal)}
${bar(s.stopped, 20, C.red)}`;
    })
    .join('\n');
  return frame(left + scale + 90, height, title, note, legend + '\n' + rows);
}

/** One cell for each kind of fraud and each system, shaded by the share caught. */
export function heatmap(
  kinds: { name: string; values: number[] }[],
  systems: { name: string; ours: boolean }[],
  title: string,
  note: string,
) {
  const left = 270,
    cell = 128,
    rowH = 34,
    top = 104;
  const width = left + systems.length * cell + 24,
    height = top + kinds.length * rowH + 44;
  const head = systems
    .map((s, j) => {
      const [a, b] = wrap(s.name);
      const x = left + j * cell + cell / 2,
        color = s.ours ? C.rose : C.ink,
        weight = s.ours ? 700 : 500;
      return (
        `<text x="${x}" y="${b ? 72 : 86}" ${FONT} font-size="12.5" text-anchor="middle" font-weight="${weight}" fill="${color}">${esc(a)}</text>` +
        (b
          ? `<text x="${x}" y="88" ${FONT} font-size="12.5" text-anchor="middle" font-weight="${weight}" fill="${color}">${esc(b)}</text>`
          : '')
      );
    })
    .join('\n');
  const mix = (v: number) => {
    const from = [0xfd, 0xfb, 0xf6],
      to = [0x2f, 0x63, 0x72];
    return `rgb(${from.map((f, k) => Math.round(f + (to[k]! - f) * (v / 100))).join(',')})`;
  };
  const rows = kinds
    .map((k, i) => {
      const y = top + i * rowH;
      return (
        `<text x="${left - 12}" y="${y + 22}" ${FONT} font-size="13.5" text-anchor="end" fill="${C.ink}">${esc(k.name)}</text>\n` +
        k.values
          .map(
            (v, j) =>
              `<rect x="${left + j * cell + 2}" y="${y + 2}" width="${cell - 4}" height="${rowH - 4}" rx="4" fill="${mix(v)}"/>` +
              `<text x="${left + j * cell + cell / 2}" y="${y + 22}" ${FONT} font-size="13" text-anchor="middle" fill="${v > 55 ? '#ffffff' : C.ink}">${pct(v)}</text>`,
          )
          .join('\n')
      );
    })
    .join('\n');
  return frame(width, height, title, note, head + '\n' + rows);
}

/** Horizontal bars with a label at the end of each. */
export function bars(
  items: { name: string; value: number; label: string; ours?: boolean }[],
  max: number,
  title: string,
  note: string,
) {
  const left = 290,
    scale = 440,
    row = 36,
    top = 66;
  const height = top + items.length * row + 40;
  const rows = items
    .map((it, i) => {
      const y = top + i * row,
        w = Math.max(2, (it.value / max) * scale);
      return `<text x="${left - 12}" y="${y + 19}" ${FONT} font-size="14" text-anchor="end" fill="${C.ink}">${esc(it.name)}</text>
<rect x="${left}" y="${y + 4}" width="${w.toFixed(1)}" height="20" fill="${it.ours ? C.rose : C.teal}"/>
<text x="${left + w + 8}" y="${y + 19}" ${FONT} font-size="13" fill="${C.ink}">${esc(it.label)}</text>`;
    })
    .join('\n');
  return frame(left + scale + 230, height, title, note, rows);
}
