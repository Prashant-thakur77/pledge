import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Networks } from '@stellar/stellar-sdk';
import { expect, it } from 'vitest';
import { Chain, NoAnswer, codeOf, invoke } from '../src/chain.ts';

const REGISTRY = 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ';

it('gives up on a network server that takes the question and never answers', async () => {
  const silent = createServer(() => undefined).listen(0);
  await new Promise((ready) => silent.once('listening', ready));
  try {
    const { port } = silent.address() as AddressInfo;
    const chain = new Chain(`http://localhost:${port}`, Networks.TESTNET, 100);
    // Never a "no": a visitor who asks about an invoice must hear that nobody could look.
    await expect(chain.read(invoke(REGISTRY, 'version'))).rejects.toThrow(NoAnswer);
    await expect(codeOf(chain, REGISTRY)).rejects.toThrow(NoAnswer);
  } finally {
    silent.closeAllConnections();
    silent.close();
  }
});
