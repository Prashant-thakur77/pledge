// Is an invoice free to finance? The free answer and the paid one, both read from the ledger.
import { xdr } from '@stellar/stellar-sdk';
import { Status } from '@pledge/sdk';
import type { Hono } from 'hono';
import { cors } from 'hono/cors';
import { invoke } from '../chain.ts';
import { NO_KEY, keyIn } from '../http.ts';
import { answer } from '../paid.ts';
import type { Service } from '../service.ts';

/** What each state of an invoice means for someone who wants to finance it. */
const STANDING: { [s in Status]: 'free' | 'taken' | 'disputed' | 'closed' } = {
  [Status.Registered]: 'free',
  [Status.Pledged]: 'taken',
  [Status.PartiallyPaid]: 'taken',
  [Status.Disputed]: 'disputed',
  [Status.Paid]: 'closed',
  [Status.Released]: 'closed',
  [Status.Cancelled]: 'closed',
};

export function checks(app: Hono, { make, limited }: Service) {
  app.get('/api/check/:key', limited('read'), async (c) => {
    const key = keyIn(c);
    if (!key) return c.json(NO_KEY, 400);
    const { chain, deployment } = make(c);
    const record = await chain.read<{ status: Status } | null | undefined>(
      invoke(deployment.registry, 'record', xdr.ScVal.scvBytes(Buffer.from(key, 'hex'))),
    );
    // `free` alone would say the same about a sold invoice and one that nobody has registered yet.
    const status = record ? STANDING[record.status] : 'not_registered';
    return c.json({ key, status, free: status === 'free' });
  });

  app.use(
    '/v1/*',
    cors({
      origin: '*',
      allowMethods: ['GET'],
      allowHeaders: ['PAYMENT-SIGNATURE'],
      exposeHeaders: ['PAYMENT-REQUIRED', 'PAYMENT-RESPONSE'],
    }),
  );
  app.get('/v1/check/:key', limited('read'), async (c) => {
    // Checked first, so that nobody pays for a typing mistake.
    const key = keyIn(c);
    if (!key) return c.json(NO_KEY, 400);
    const ctx = make(c);
    if (!ctx.paid) return c.json({ error: 'Paid checks run on testnet only.' }, 404);
    return ctx.paid.handle(c, () => answer(ctx, key));
  });
}
