import { afterEach, expect, it, vi } from 'vitest';
import { Rpc } from '../src/rpc.ts';

afterEach(() => vi.unstubAllGlobals());
const answer = () => Response.json({ result: { latestLedger: 7, oldestLedger: 1 } });

it('asks again when a call gets no answer', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('fetch failed'))
    .mockImplementation(async () => answer());
  vi.stubGlobal('fetch', fetch);
  expect((await new Rpc('http://rpc').health()).latestLedger).toBe(7);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('says which call failed when nobody answers', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
  await expect(new Rpc('http://rpc').health()).rejects.toThrow('RPC getHealth: no answer (fetch failed)');
});

it('does not ask again after an error it was given', async () => {
  const fetch = vi.fn().mockImplementation(async () => new Response('', { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  await expect(new Rpc('http://rpc').health()).rejects.toThrow('HTTP 503');
  expect(fetch).toHaveBeenCalledTimes(1);
});
