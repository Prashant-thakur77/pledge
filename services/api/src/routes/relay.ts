// Pays the network fee of a visitor's call.
import type { Hono } from 'hono';
import { bodyOf, outlive } from '../http.ts';
import { asJson, isNoteCall, onItsWay, parseSubmission, policyOf, refusedBy, unsent } from '../relay.ts';
import type { Service } from '../service.ts';

export function relay(app: Hono, { make, limited }: Service) {
  app.post('/api/relay', limited('relay'), async (c) => {
    const ctx = make(c);
    const call = parseSubmission(await bodyOf(c));
    const refused = refusedBy(policyOf(ctx.deployment), call);
    if (refused && !(await isNoteCall(ctx.chain, ctx.deployment, call)))
      return c.json({ success: false, error: refused }, 403);
    const result = onItsWay(await outlive(c, ctx.relay(call)));
    return c.json({ ...asJson(result), ...(unsent(result) && { unsent: true }) }, result.success ? 200 : 422);
  });
}
