// MOCK helpers for visitors who want to try the register without an invoice, an account or money of their own.
import { StrKey } from '@stellar/stellar-sdk';
import type { Context as HttpContext, Hono } from 'hono';
import { demoBind, demoFund, demoInvoice, demoOffer, offersOver } from '../demo.ts';
import { bodyOf, isAccount, outlive } from '../http.ts';
import { type RelayResult, asJson, parseSubmission } from '../relay.ts';
import type { Service } from '../service.ts';

const NO_ACCOUNT = { error: 'That is not an account.' };
const mock = (c: HttpContext, result: RelayResult) =>
  c.json({ mock: true, ...asJson(result) }, result.success ? 200 : 422);

export function demo(app: Hono, { make, visitor, limited }: Service) {
  app.post('/api/demo/invoice', limited('demo'), async (c) => {
    const helpers = make(c).demo;
    if (!helpers) return c.json({ error: 'Demo helpers are off.' }, 404);
    const { country, total } = await bodyOf(c);
    if (country !== 'IN' && country !== 'BR') return c.json({ error: 'country is IN or BR' }, 400);
    const asked = typeof total === 'object' ? NaN : Number(total);
    const amount = Math.round(Math.min(Math.max(asked || 900, 1), 1_500) * 100) / 100;
    return c.json({ mock: true, ...demoInvoice(country, amount, helpers.invoiceKey) });
  });

  app.post('/api/demo/bind', limited('demo'), async (c) => {
    const body = await bodyOf(c);
    return mock(c, await outlive(c, demoBind(make(c), parseSubmission(body), String(body.identifier))));
  });

  /** Creates a test account through the network's faucet. The browser may not reach it, and it fails now and then. */
  app.post('/api/demo/account', limited('demo'), async (c) => {
    const { account } = await bodyOf(c);
    if (typeof account !== 'string' || !StrKey.isValidEd25519PublicKey(account)) return c.json(NO_ACCOUNT, 400);
    const { friendbot } = make(c);
    for (let attempt = 1; attempt <= 3; attempt++) {
      const r = await fetch(`${friendbot}?addr=${account}`, { signal: AbortSignal.timeout(20_000) }).catch(
        () => undefined,
      );
      if (r?.ok || (r && /AlreadyExist/i.test(await r.text()))) return c.json({ ok: true });
      if (attempt < 3) await new Promise((done) => setTimeout(done, 300 * attempt));
    }
    return c.json({ error: 'The test network did not create the account. Try again in a minute.' }, 502);
  });

  app.post('/api/demo/fund', limited('demo'), async (c) => {
    const { account } = await bodyOf(c);
    if (!isAccount(account)) return c.json(NO_ACCOUNT, 400);
    return mock(c, await outlive(c, demoFund(make(c), account, visitor(c))));
  });

  app.post('/api/demo/offer', limited('demo'), async (c) => {
    // Without a body it is an offer to anyone.
    const { soon, only } = await bodyOf(c).catch((): { soon?: unknown; only?: unknown } => ({}));
    if (only !== undefined && !isAccount(only)) return c.json(NO_ACCOUNT, 400);
    const over = await offersOver(make(c).db, visitor(c));
    if (over) return c.json({ mock: true, success: false, error: over }, 422);
    return mock(c, await outlive(c, demoOffer(make(c), { soon: soon === true, only })));
  });
}
