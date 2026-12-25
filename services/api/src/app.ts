import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { NoAnswer } from './chain.ts';
import { BadRequest } from './http.ts';
import { checks } from './routes/checks.ts';
import { demo } from './routes/demo.ts';
import { notices } from './routes/notices.ts';
import { passport } from './routes/passport.ts';
import { records } from './routes/records.ts';
import { relay } from './routes/relay.ts';
import { stats } from './routes/stats.ts';
import { type Make, service } from './service.ts';

export function createApp(make: Make) {
  const app = new Hono();
  app.onError((e, c) => {
    if (e instanceof BadRequest) return c.json({ error: e.message }, 400);
    console.error(e);
    if (e instanceof NoAnswer)
      return c.json({ error: 'The Stellar network did not answer, so this is not known. Try again in a minute.' }, 503);
    return c.json({ error: 'Something went wrong here. Try again in a minute.' }, 500);
  });
  app.use('/api/*', cors({ origin: '*', allowMethods: ['GET'] }));
  const shared = service(make);
  for (const routes of [stats, records, passport, checks, notices, relay, demo]) routes(app, shared);
  app.all('/api/*', (c) => c.json({ error: 'There is nothing at this address.' }, 404));
  return app;
}
