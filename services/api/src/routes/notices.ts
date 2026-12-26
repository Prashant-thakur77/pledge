// What visitors tell the service: calls that the contract refused them, and requests from sellers to buyers.
import { createHash } from 'node:crypto';
import { type ErrorCode, ackKey, fromHex, toHex } from '@pledge/sdk';
import type { Hono } from 'hono';
import { describeError, invoiceOf, readCall } from '../chain.ts';
import { requestsOver } from '../demo.ts';
import { KEY, bodyOf, isAccount } from '../http.ts';
import { parseSubmission } from '../relay.ts';
import type { Service } from '../service.ts';

/** The public log of refusals takes this many a day, whoever sends them. */
export const REFUSALS_PER_DAY = 500;
/** No invoice is due after this, in seconds. */
const YEAR_2100 = 4_102_444_800;

export function notices(app: Hono, { make, visitor, limited, fresh }: Service) {
  app.get('/api/blocked', limited('read'), async (c) => {
    const rows = await make(c).db.all<{ at: string; fn: string; code: ErrorCode; key: string | null }>(
      'SELECT at, fn, code, key FROM blocked ORDER BY at DESC LIMIT 25',
    );
    return c.json({ blocked: rows.map((r) => ({ ...r, ...describeError(r.code) })) });
  });

  // A refused call leaves no trace on the ledger. A visitor reports the call,
  // and it is only logged if the contract refuses it here too.
  app.post('/api/blocked', limited('demo', 'refused '), async (c) => {
    const ctx = make(c);
    const { func } = parseSubmission({ ...(await bodyOf(c)), auth: [] });
    const call = readCall(func);
    if (call?.contract !== ctx.deployment.registry) return c.json({ error: 'Not a call to the registry.' }, 400);
    const code = await ctx.chain.refusal(func);
    if (code === undefined) return c.json({ blocked: false });
    const at = new Date().toISOString();
    const nameless = call.fn === 'register' || call.fn === 'bind';
    const key = nameless ? null : invoiceOf(call);
    // Anyone can make up refused calls. So the invoice must exist, one about the same invoice and reason counts
    // once a minute, and there is an end to it each day. Calls that name no invoice cannot use up more than half of it.
    const most = nameless ? REFUSALS_PER_DAY / 2 : REFUSALS_PER_DAY;
    const id = createHash('sha256')
      .update([call.fn, code, key, at.slice(0, 16)].join())
      .digest('hex');
    await fresh(c)
      .then(({ late: { records } }) =>
        ctx.db.batch([
          [
            `INSERT OR IGNORE INTO blocked SELECT ?, ?, ?, ?, ? WHERE (? OR EXISTS (SELECT 1 FROM records WHERE key = ?))
        AND (SELECT count(*) FROM (SELECT 1 FROM blocked WHERE at >= ? LIMIT ?)) < ?`,
            id,
            at,
            call.fn,
            code,
            key,
            Number(nameless || (key !== null && records.has(key))),
            key,
            at.slice(0, 10),
            most,
            most,
          ],
        ]),
      )
      .catch((e) => console.error(e)); // The visitor still gets the reason.
    return c.json({ blocked: true, ...describeError(code) });
  });

  app.get('/api/ack-requests', limited('read'), async (c) => {
    const { db } = make(c);
    const buyer = c.req.query('buyer') ?? '';
    const rows = await db.all<{ id: string; at: string; seller: string; claim: string }>(
      'SELECT id, at, seller, claim FROM ack_requests WHERE buyer = ? ORDER BY at DESC LIMIT 200',
      buyer,
    );
    // Once the buyer has confirmed a debt, the register holds it under a key made from the account and the seller's reference.
    const asked = rows.map((r) => {
      const claim = JSON.parse(r.claim) as { invoice_ref: string };
      return { ...r, claim, key: toHex(ackKey(buyer, fromHex(claim.invoice_ref))) };
    });
    const confirmed = await db.all<{ key: string }>(
      'SELECT key FROM records WHERE key IN (SELECT value FROM json_each(?))',
      JSON.stringify(asked.map((r) => r.key)),
    );
    const keys = new Set(confirmed.map((r) => r.key));
    return c.json({ requests: asked.filter((r) => !keys.has(r.key)) });
  });

  app.post('/api/ack-requests', limited('demo'), async (c) => {
    const { buyer, seller, invoice_ref, face, currency, due } = await bodyOf(c);
    /** The buyer's desk reads the claim as it is stored, so a list that only looks right as text must not get in. */
    const text = (value: unknown, shape: RegExp): value is string => typeof value === 'string' && shape.test(value);
    const ok =
      isAccount(buyer) &&
      isAccount(seller) &&
      text(invoice_ref, KEY) &&
      text(typeof face === 'number' ? String(face) : face, /^[1-9]\d{0,17}$/) &&
      text(currency, /^[A-Z]{3}$/) &&
      Number.isSafeInteger(due) &&
      Number(due) > 0 &&
      Number(due) < YEAR_2100;
    if (!ok) return c.json({ error: 'The request is incomplete.' }, 400);
    if (await requestsOver(make(c).db, visitor(c)))
      return c.json({ error: 'Your network address has sent its share of requests for today.' }, 429);
    const claim = JSON.stringify({ seller, invoice_ref, face: String(face), currency, due });
    const id = createHash('sha256').update(`${buyer}${claim}`).digest('hex');
    await make(c).db.batch([
      ['INSERT OR IGNORE INTO ack_requests VALUES (?, ?, ?, ?, ?)', id, new Date().toISOString(), buyer, seller, claim],
    ]);
    return c.json({ id });
  });
}
