import { Networks } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { few } from '../src/lib/few';
import { noteAddress } from '../src/lib/note-address';

const FACTORY = 'CDHHNE5V4Q4XYAI7EIFRL5OYFQ7UMFTC6DOXKZBZAUAU44MBAH3COBN2';

describe('the address of an invoice’s notes', () => {
  // Two invoices on testnet whose recorded owner is the note that the factory deployed.
  it('is the one the ledger has', () => {
    expect(
      noteAddress(FACTORY, 'b32a00fb8c0a637bff71df54e61e0cc8cde149cd422e3cf80069bbe043618697', Networks.TESTNET),
    ).toBe('CBKHERN4YGNCYROAOLJAHQM2XWP2M5B6I2B6PZP4CVEP2RDMMF2W55J5');
    expect(
      noteAddress(FACTORY, '3759ba3ee76b0f0c8bc69ebaefcdb7ba5c36b2f35f145998accbddb3ccc3b877', Networks.TESTNET),
    ).toBe('CAEXWMJOLWA2HTMAXUVICD766VLT3VEL7M2MH4BF45NDVIR52YKYWMVC');
  });
  it('is never a passkey account that holds an invoice', () => {
    expect(
      noteAddress(FACTORY, '51dcd75f5626da8eea0fc4605257c97cddffa2eeb53c21e7dbdfe018c666abb4', Networks.TESTNET),
    ).not.toBe('CCT5PCPCGTIU2F4GUCWKP46TM3GIPNJRB6ML264YVVRNPI67E6PE3H6V');
  });
});

describe('work on a long list', () => {
  it('runs a few at a time and keeps the order', async () => {
    let running = 0,
      most = 0;
    const out = await few(
      [5, 1, 4, 2, 3, 0],
      async (n) => {
        most = Math.max(most, ++running);
        await new Promise((done) => setTimeout(done, n));
        running--;
        return n * 2;
      },
      3,
    );
    expect(out).toEqual([10, 2, 8, 4, 6, 0]);
    expect(most).toBe(3);
  });
  it('passes a failure on', async () => {
    await expect(
      few([1, 2], async (n) => {
        if (n === 2) throw new Error('no');
      }),
    ).rejects.toThrow('no');
    expect(await few([], async () => 1)).toEqual([]);
  });
});
