// The price guard on testnet: who it asks, and its constructor arguments.
import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

export interface GuardSource {
  provider: string;
  /** What the feed measures, for people. */
  name: string;
  contract: string;
  /** The asset code of a SEP-40 oracle, or the feed id of a Chainlink proxy. */
  feed: { sep40: string } | { chainlink: string };
  decimals: number;
  max_age: number;
}

// Addresses from https://developers.stellar.org/docs/data/oracles/oracle-providers, feed id from
// https://docs.chain.link/data-feeds/price-feeds/addresses?network=stellar (read on 24 December 2026).
export const EUR_SOURCES: GuardSource[] = [
  {
    provider: 'reflector',
    name: 'Reflector, exchange rates, EUR',
    decimals: 14,
    max_age: 1_800,
    contract: 'CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W',
    feed: { sep40: 'EUR' },
  },
  {
    provider: 'reflector',
    name: 'Reflector, crypto exchanges, EURC',
    decimals: 14,
    max_age: 1_800,
    contract: 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63',
    feed: { sep40: 'EURC' },
  },
  {
    // Chainlink writes a new round when the price moves 0.5%, or once in 86,355 seconds.
    provider: 'chainlink',
    name: 'Chainlink, EURC / USD',
    decimals: 18,
    max_age: 25 * 3_600,
    contract: 'CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4',
    feed: { chainlink: '01962615c3000332000000000000000000000000000000000000000000000000' },
  },
];
export const GUARD_RULES = { min_providers: 2, max_spread_bps: 200, resolution: 300 };

const symbol = (s: string) => xdr.ScVal.scvSymbol(s);
const u32 = (n: number) => xdr.ScVal.scvU32(n);
const entry = (key: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: symbol(key), val });
export const other = (code: string) => xdr.ScVal.scvVec([symbol('Other'), symbol(code)]);

export function guardRules(sources: GuardSource[], code = 'EUR'): xdr.ScVal {
  const list = sources.map((s) => {
    const contract = Address.fromString(s.contract).toScVal();
    return xdr.ScVal.scvMap([
      entry('decimals', u32(s.decimals)),
      entry(
        'feed',
        'sep40' in s.feed
          ? xdr.ScVal.scvVec([symbol('Sep40'), contract, other(s.feed.sep40)])
          : xdr.ScVal.scvVec([symbol('Chainlink'), contract, xdr.ScVal.scvBytes(Buffer.from(s.feed.chainlink, 'hex'))]),
      ),
      entry('max_age', nativeToScVal(s.max_age, { type: 'u64' })),
      entry('provider', symbol(s.provider)),
    ]);
  });
  return xdr.ScVal.scvMap([
    entry('assets', xdr.ScVal.scvMap([entry(code, xdr.ScVal.scvVec(list))])),
    entry('max_spread_bps', u32(GUARD_RULES.max_spread_bps)),
    entry('min_providers', u32(GUARD_RULES.min_providers)),
    entry('resolution', u32(GUARD_RULES.resolution)),
  ]);
}
