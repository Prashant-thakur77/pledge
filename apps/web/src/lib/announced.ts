/** The next version of the register's code. Once its waiting period is over, anyone may carry the change out. */
export interface Announced {
  wasm_hash: string;
  ready_at: string;
}

/** Whether the register runs code that this site has published, and how to say so. */
export function codeOf(code: string, now: { wasm_hash: string }, next?: Announced, time = Date.now()) {
  if (code === now.wasm_hash) return { right: true, text: 'The register runs the code with the hash below.' };
  if (code === next?.wasm_hash && time >= Date.parse(next.ready_at))
    return { right: true, text: 'The register runs the next version by now, whose hash was announced below.' };
  return { right: false, text: `The register runs other code: ${code}.` };
}
