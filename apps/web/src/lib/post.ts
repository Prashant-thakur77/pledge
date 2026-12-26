'use client';

/** Sends JSON to the service. Throws the service's own words when it will not do what was asked. */
export async function post<T>(path: string, body: object): Promise<T> {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    // Longer than the service waits for the ledger.
    signal: AbortSignal.timeout(180_000),
  });
  // An error page is not JSON.
  const answer = (await r.json().catch(() => undefined)) as (T & { success?: boolean; error?: string }) | undefined;
  if (!r.ok || !answer || answer.success === false)
    throw new Error(answer?.error ?? 'The service is not answering. Try again in a minute.');
  return answer;
}

/** Has the demo seller offer an invoice, and waits until the list can show it. */
export async function askForOffer(wish: { soon?: true; only?: string } = {}): Promise<{ key?: string; due?: number }> {
  const offer = await post<{ key?: string; due?: number }>('/api/demo/offer', wish);
  await new Promise((done) => setTimeout(done, 6_000));
  return offer;
}
