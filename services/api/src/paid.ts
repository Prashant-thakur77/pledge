// The paid check: one answer about one invoice for a fraction of a cent, paid
// in USDC over x402. Nobody needs an account with us, so a program can use it.
import { type FacilitatorClient, HTTPFacilitatorClient, x402HTTPResourceServer } from '@x402/core/http';
import { x402ResourceServer } from '@x402/core/server';
import type { Network } from '@x402/core/types';
import { ExactStellarScheme } from '@x402/stellar/exact/server';
import { Level, Status, bucket } from '@pledge/sdk';
import { nativeToScVal, xdr } from '@stellar/stellar-sdk';
import type { Context as HttpContext } from 'hono';
import { address, bytes, invoke } from './chain.ts';
import type { Context } from './context.ts';

export interface PaidOptions {
  /** CAIP-2 name of the network that payments use. */
  network: Network;
  payTo: string;
  /** For example "$0.001". */
  price: string;
  facilitator: FacilitatorClient;
}

export const facilitatorAt = (url: string): FacilitatorClient => new HTTPFacilitatorClient({ url });

/** What a financier learns about an invoice. Amounts are given as ranges. */
export interface CheckAnswer {
  key: string;
  registered: boolean;
  /** True when a financier could take the invoice now. */
  free: boolean;
  status: string;
  level: number | null;
  level_name: string | null;
  /** The signature came from a TEST key, not from a government. */
  test_key: boolean;
  currency: string | null;
  face_bucket: string | null;
  /** What the seller already owes, in the currency of this invoice, on invoices whose amount no government signed. */
  exposure_bucket: string | null;
  due: number | null;
  ledger: number;
}

interface LedgerRecord {
  level: Level;
  seller: string;
  face: bigint;
  currency: string;
  due: bigint;
  status: Status;
  test_key: boolean;
}

export async function answer({ chain, deployment }: Context, key: string): Promise<CheckAnswer> {
  const id = bytes(key);
  const ask = <T>(fn: string, ...args: xdr.ScVal[]) => chain.readAt<T>(invoke(deployment.registry, fn, ...args));
  const { value: r, ledger } = await ask<LedgerRecord | null | undefined>('record', id);
  if (!r) {
    return {
      key,
      registered: false,
      free: false,
      status: 'NotRegistered',
      level: null,
      level_name: null,
      test_key: false,
      currency: null,
      face_bucket: null,
      exposure_bucket: null,
      due: null,
      ledger,
    };
  }
  const { value: exposure } = await ask<bigint>(
    'exposure',
    address(r.seller),
    nativeToScVal(r.currency, { type: 'symbol' }),
  );
  return {
    key,
    registered: true,
    free: r.status === Status.Registered,
    status: Status[r.status]!,
    level: r.level,
    level_name: Level[r.level]!,
    test_key: r.test_key,
    currency: r.currency,
    face_bucket: bucket(r.face),
    exposure_bucket: bucket(exposure),
    due: Number(r.due),
    ledger,
  };
}

/** Asks for a payment, and takes it only when there is an answer to give. */
export class PaidCheck {
  readonly #http: x402HTTPResourceServer;
  #ready = false;

  constructor(o: PaidOptions) {
    this.#http = new x402HTTPResourceServer(
      new x402ResourceServer(o.facilitator).register(o.network, new ExactStellarScheme()),
      {
        'GET /v1/check/*': {
          accepts: { scheme: 'exact', network: o.network, payTo: o.payTo, price: o.price },
          description: 'Is this invoice free to finance, how well is it proven, and how exposed is its seller?',
          mimeType: 'application/json',
        },
      },
    );
  }

  async handle(c: HttpContext, run: () => Promise<object>): Promise<Response> {
    try {
      if (!this.#ready) await this.#http.initialize();
      this.#ready = true;
    } catch (e) {
      // The facilitator may be back for the next request.
      console.error(e);
      return c.json({ error: 'Payments are not available right now. The free check is at /api/check.' }, 503);
    }
    const request = {
      adapter: {
        getHeader: (name: string) => c.req.header(name),
        getMethod: () => c.req.method,
        getPath: () => c.req.path,
        getUrl: () => c.req.url,
        // This address is for programs, so it never answers with a web page.
        getAcceptHeader: () => 'application/json',
        getUserAgent: () => '',
      },
      path: c.req.path,
      method: c.req.method,
    };
    const send = (r: { status: number; headers: Record<string, string>; body?: unknown }) => {
      const headers = new Headers(r.headers);
      headers.set('content-type', 'application/json');
      return new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers });
    };

    const result = await this.#http.processHTTPRequest(request);
    if (result.type === 'payment-error') return send(result.response);
    if (result.type !== 'payment-verified') throw new Error('the paid check ran without a payment');
    const body = await run();
    const paid = await this.#http.processSettlement(
      result.paymentPayload,
      result.paymentRequirements,
      result.declaredExtensions,
      { request },
    );
    return paid.success ? send({ status: 200, headers: paid.headers, body }) : send(paid.response);
  }
}
