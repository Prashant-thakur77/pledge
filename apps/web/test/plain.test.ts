import { afterEach, describe, expect, it, vi } from 'vitest';
import { kept, remembers } from '../src/lib/keep';
import { plain } from '../src/lib/plain';
import { ServiceError, get, isRegistered } from '../src/lib/records';

afterEach(() => vi.unstubAllGlobals());
const KEY = 'ab'.repeat(32);
const answers = (status: number, body: string) => vi.stubGlobal('fetch', async () => new Response(body, { status }));

describe('an error in plain words', () => {
  it('says the same for a request without an answer in every browser', () => {
    const same = [
      'Failed to fetch',
      'NetworkError when attempting to fetch resource.',
      'Load failed',
      'Network Error',
      'fetch failed',
    ];
    for (const text of same)
      expect(plain(new TypeError(text)), text).toBe('No answer came back. Check your connection and try again.');
    // A request that hung until its time was up.
    expect(plain(new DOMException('signal timed out', 'TimeoutError'))).toBe(
      'No answer came back. Check your connection and try again.',
    );
  });
  it('does not show the reader a parser error', () => {
    let error: unknown;
    try {
      JSON.parse('<h1>Bad gateway</h1>');
    } catch (e) {
      error = e;
    }
    expect(plain(error)).toBe('The service is not answering. Try again in a minute.');
  });
  it('knows a passkey request that was closed, and keeps any other sentence', () => {
    expect(plain(Object.assign(new Error('x'), { name: 'NotAllowedError' }))).toMatch(/cancelled/);
    expect(plain(new Error('Enter an amount above zero.\n  at f'))).toBe('Enter an amount above zero.');
    expect(plain('text')).toBe('text');
  });
  it('reads the plain objects that a wallet throws', () => {
    for (const message of ['The user closed the modal.', 'The user rejected this request.', 'User declined access'])
      expect(plain({ code: -1, message }), message).toBe('You closed the wallet or said no. Nothing was sent.');
    expect(plain({ code: -3, message: 'Please set the wallet first' })).toBe('Please set the wallet first');
    expect(plain(undefined)).toBe('undefined');
  });
  it('says what to do about a passkey whose account this browser never kept', () => {
    for (const text of [
      'Wallet CDJM has unverified birth provenance. The indexer did not return one complete schema-2 birth claim.',
      'Smart account contract not found on-chain for credential Fpn',
    ])
      expect(plain(new Error(text))).toMatch(/^This browser does not know the account of that passkey/);
  });
});

describe('asking whether an invoice is registered', () => {
  it("takes only the register's own no for a no", async () => {
    answers(200, '{"record":{}}');
    expect(await isRegistered(KEY)).toBe(true);
    answers(404, '{"error":"This invoice is not in the register."}');
    expect(await isRegistered(KEY)).toBe(false);
    for (const [status, body] of [
      [503, '{"error":"The network did not answer."}'],
      [502, '<h1>Bad gateway</h1>'],
      [500, ''],
    ] as const) {
      answers(status, body);
      await expect(isRegistered(KEY), String(status)).rejects.toThrow(ServiceError);
    }
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(isRegistered(KEY)).rejects.toThrow('Failed to fetch');
    // It asks three times before it gives up.
  }, 15_000);
  it('does not take an error page with a good status for an answer', async () => {
    answers(200, '<h1>Sign in to this network</h1>');
    await expect(get('/api/stats')).rejects.toThrow('not answering');
  });
  it('asks again when only half of an answer came', async () => {
    const bodies = ['{"records":4', '{"records":4}'];
    vi.stubGlobal('fetch', async () => new Response(bodies.shift(), { status: 200 }));
    expect(await get('/api/stats')).toEqual({ records: 4 });
  });
});

describe('what the browser remembers', () => {
  it("uses the browser's storage when it can", () => {
    const box = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => box.get(k) ?? null,
      setItem: (k: string, v: string) => box.set(k, v),
      removeItem: (k: string) => box.delete(k),
    });
    expect(remembers()).toBe(true);
    kept.set('a', '1');
    expect([box.get('a'), kept.get('a')]).toEqual(['1', '1']);
    kept.remove('a');
    expect(kept.get('a')).toBeNull();
  });
  it('keeps things for this visit when storage is blocked or full', () => {
    const no = () => {
      throw new Error('SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: no, setItem: no, removeItem: no });
    expect(remembers()).toBe(false);
    expect(kept.get('b')).toBeNull();
    kept.set('b', '2');
    expect(kept.get('b')).toBe('2');
    kept.remove('b');
    expect(kept.get('b')).toBeNull();
  });
});
