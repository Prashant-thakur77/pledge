import { Keypair, rpc } from '@stellar/stellar-sdk';
import { afterEach, expect, it, vi } from 'vitest';
import { refused } from '../../../packages/sdk/test/events';
import { quoteOf } from '../src/lib/quote';

const REGISTRY = 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ';
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';

afterEach(() => {
  vi.useRealTimers();
});

it.each([
  [14, 1],
  [15, 1],
  // A server that has not seen the invoice yet is asked again.
  [20, 6],
])('says in words why there is no price when the register refuses with %i', async (code, asked) => {
  vi.useFakeTimers();
  let calls = 0;
  const server = {
    simulateTransaction: async () => {
      calls++;
      return { error: `HostError: Error(Contract, #${code})`, events: [refused(REGISTRY, code)] };
    },
  } as unknown as rpc.Server;
  const session = {
    net: { server, passphrase: 'test', reader: Keypair.random().publicKey() },
    config: { registry: REGISTRY, tokens: { USDC } },
  };
  const quote = quoteOf(session as never, 'cd'.repeat(32)).catch((e: Error) => e.message);
  await vi.runAllTimersAsync();
  expect(await quote).toMatch(/^[A-Z][^#]+\.$/);
  expect(calls).toBe(asked);
});
