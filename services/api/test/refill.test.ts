import { Keypair, scValToNative } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { type Submission, readCall } from '../src/chain.ts';
import { KEEP_BACK } from '../src/demo.ts';
import { LOW, REFILL, refill } from '../src/refill.ts';

const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const A = 'CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG';
const B = 'CA4YZWX2MW4IUPRXNUIH7TYEXPF4AAVLIJCU4U72C3NQRXNH3F55PH63';
const treasury = Keypair.random();

function setup(
  tills: Record<string, bigint>,
  reserve: bigint,
  answer = { success: true, hash: 'h', status: 'confirmed' } as const,
) {
  const sent: unknown[][] = [];
  const chain = {
    read: async <T>(func: Submission['func']) => {
      const who = scValToNative(readCall(func)!.args[0]!) as string;
      return (who === treasury.publicKey() ? reserve : tills[who]) as T;
    },
    signed: async (func: Submission['func']) => ({ func, auth: [] }),
  };
  const run = (
    relay = async ({ func }: Submission) => {
      sent.push([readCall(func)!.fn, ...readCall(func)!.args.map((a) => scValToNative(a) as unknown)]);
      return answer;
    },
  ) => refill(chain, relay, treasury, USDC, [A, B]);
  return { sent, run };
}

describe('refill', () => {
  it('leaves apps alone that have enough', async () => {
    const { sent, run } = setup({ [A]: LOW, [B]: LOW * 2n }, KEEP_BACK * 2n);
    expect(await run()).toBeUndefined();
    expect(sent).toEqual([]);
  });

  it('fills only the emptiest one', async () => {
    const { sent, run } = setup({ [A]: LOW - 1n, [B]: 0n }, KEEP_BACK + REFILL);
    expect(await run()).toEqual({ app: B, tx: 'h' });
    expect(sent).toEqual([['transfer', treasury.publicKey(), B, REFILL]]);
  });

  it('never takes the treasury below its reserve', async () => {
    const { sent, run } = setup({ [A]: 0n, [B]: LOW }, KEEP_BACK + REFILL - 1n);
    expect(await run()).toMatchObject({ app: A, error: expect.stringContaining('reserve') });
    expect(sent).toEqual([]);
  });

  it('says so when the payment fails', async () => {
    const { run } = setup({ [A]: 0n, [B]: LOW }, KEEP_BACK * 2n);
    expect(await run(async () => ({ success: false, error: 'busy' }) as never)).toEqual({ app: A, error: 'busy' });
  });
});
