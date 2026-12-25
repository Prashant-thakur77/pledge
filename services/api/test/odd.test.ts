// Requests that nobody should send. None may end in an error of ours.
import { Keypair, type xdr } from '@stellar/stellar-sdk';
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { NoAnswer } from '../src/chain.ts';
import type { Context } from '../src/context.ts';
import { openSqlite } from '../src/sqlite.ts';

const CONTRACT = 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ';
const invoiceKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
}).privateKey;
const KEY = 'ab'.repeat(32);
const ODD = [
  '',
  ' ',
  '0',
  '-1',
  '1e309',
  'NaN',
  '0x10',
  'null',
  'undefined',
  '[]',
  '{}',
  ',',
  '1,,2',
  '%',
  '%00',
  '%FF',
  '..%2F..',
  "' OR 1=1 --",
  '"',
  '💥',
  'ａ',
  'x'.repeat(4000),
  KEY.toUpperCase(),
  CONTRACT,
  Keypair.random().publicKey(),
];
const LISTS = ['limit', 'status', 'seller', 'owner', 'buyer', 'buyer_ref', 'offered', 'visitors', 'before'];
const BODIES = [
  '',
  'null',
  'true',
  '1',
  '"text"',
  '[]',
  '{}',
  '{',
  '[null]',
  '{"func":null,"auth":null}',
  '{"func":"AAAA","auth":"x"}',
  '{"func":"!!!!","auth":[]}',
  '{"func":[],"auth":[null]}',
  '{"account":5}',
  '{"account":{}}',
  '{"account":[]}',
  '{"country":"IN","total":"1e999"}',
  '{"country":"BR","total":-1}',
  '{"country":"IN","total":{}}',
  '{"country":null}',
  '{"identifier":null,"func":"","auth":[]}',
  `{"buyer":"${CONTRACT}","seller":"${CONTRACT}","invoice_ref":[],"face":{},"currency":"USD","due":null}`,
  '{"soon":"yes"}',
  '['.repeat(3000),
];

const contexts: [string, unknown][] = [
  [
    'the network answers',
    {
      read: async () => null,
      readAt: async () => ({ value: null, ledger: 1 }),
      refusal: async () => undefined,
      signed: async (func: xdr.HostFunction) => ({ func, auth: [] }),
    },
  ],
  [
    'the network is silent',
    Object.fromEntries(
      ['read', 'readAt', 'refusal', 'signed'].map((k) => [
        k,
        async () => {
          throw new NoAnswer('offline');
        },
      ]),
    ),
  ],
];
const context = (chain: unknown) =>
  ({
    deployment: {
      network: 'test',
      registry: CONTRACT,
      tokens: { USDC: CONTRACT, EURC: CONTRACT },
      id_salt: 'aa'.repeat(32),
      ledger: 1,
      passport: CONTRACT,
      cover: CONTRACT,
      vault: CONTRACT,
    },
    db: openSqlite(),
    rpc: {
      health: async () => {
        throw new Error('offline');
      },
    },
    chain,
    friendbot: 'http://127.0.0.1:1',
    relay: async () => ({ success: false, why: 'down', error: 'offline' }),
    demo: { binder: Keypair.random(), treasury: Keypair.random(), seller: Keypair.random(), invoiceKey },
    allow: async () => true,
  }) as unknown as Context;

beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterAll(() => {
  vi.restoreAllMocks();
});

it.each(contexts)('no odd address breaks the service when %s', async (_, chain) => {
  const ctx = context(chain);
  const app = createApp(() => ctx);
  const paths = [
    ...ODD.flatMap((x) => [
      `/api/records/${x}`,
      `/api/records/${x}/standing`,
      `/api/passport/of/${x}`,
      `/api/seller/${x}/exposure`,
      `/api/check/${x}`,
      `/v1/check/${x}`,
      `/api/ack-requests?buyer=${x}`,
      `/api/${x}`,
    ]),
    ...LISTS.flatMap((name) => ODD.map((x) => `/api/records?${name}=${x}`)),
    `/api/records?${LISTS.map((n) => `${n}=1&${n}=2`).join('&')}`,
    '/api//records',
    '//api/records',
    '/api/records?limit',
    '/api/stats?x=%',
    '/api/status',
    '/api/blocked',
    '/api/passport',
    '/api/health',
  ];
  const broken: string[] = [];
  for (const path of paths) {
    const { status } = await app.request(path);
    if (status >= 500 && status !== 503) broken.push(`${status} ${path.slice(0, 80)}`);
  }
  expect(broken).toEqual([]);
});

it.each(contexts)('no odd body breaks the service when %s', async (_, chain) => {
  const ctx = context(chain);
  const app = createApp(() => ctx);
  const broken: string[] = [];
  for (const path of [
    '/api/blocked',
    '/api/ack-requests',
    '/api/relay',
    '/api/demo/bind',
    '/api/demo/account',
    '/api/demo/fund',
    '/api/demo/offer',
    '/api/demo/invoice',
  ]) {
    for (const body of BODIES) {
      const { status } = await app.request(path, { method: 'POST', body });
      if (status >= 500 && status !== 503) broken.push(`${status} ${path} ${body.slice(0, 60)}`);
    }
  }
  expect(broken).toEqual([]);
});
