import { Address, xdr } from '@stellar/stellar-sdk';
import { bytes } from './chain.ts';
import type { Plain, RpcEvent, ScJson } from './fold.ts';
import { plain } from './fold.ts';

/** A small JSON-RPC client that asks for readable JSON in place of XDR. */
export class Rpc {
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }

  async call<T>(method: string, params?: object): Promise<T> {
    const ask = () =>
      fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(20_000),
      });
    // Every call here only reads, so one that never got an answer can be asked again.
    const response = await ask().catch(async () => {
      await new Promise((done) => setTimeout(done, 300));
      return ask().catch((e: Error) => {
        throw new Error(`RPC ${method}: no answer (${e.message})`);
      });
    });
    if (!response.ok) throw new Error(`RPC ${method}: HTTP ${response.status}`);
    const { result, error } = (await response.json()) as { result?: T; error?: { code: number; message: string } };
    if (error || result === undefined) throw new Error(`RPC ${method}: ${error?.message ?? 'empty answer'}`);
    return result;
  }

  events(contract: string, from: { cursor: string } | { startLedger: number }, limit: number) {
    const { cursor, startLedger } = from as { cursor?: string; startLedger?: number };
    return this.call<{ events: RpcEvent[]; cursor: string; latestLedger: number; oldestLedger: number }>('getEvents', {
      ...(cursor ? {} : { startLedger }),
      filters: [{ type: 'contract', contractIds: [contract] }],
      pagination: { limit, ...(cursor ? { cursor } : {}) },
      xdrFormat: 'json',
    });
  }

  health = () => this.call<{ latestLedger: number; oldestLedger: number }>('getHealth');

  /** The registry's own records, keyed by invoice, as they stand in ledger `since` or later. */
  async records(contract: string, keys: string[], since = 0): Promise<Map<string, { [field: string]: Plain }>> {
    const found = new Map<string, { [field: string]: Plain }>();
    if (keys.length === 0) return found;
    const { entries, latestLedger } = await this.call<{
      entries: { dataJson: { contract_data?: { val: ScJson } } }[];
      latestLedger: number;
    }>('getLedgerEntries', {
      xdrFormat: 'json',
      keys: keys.map((key) => invoiceKey(contract, key)),
    });
    if (latestLedger < since) throw new Error(`RPC getLedgerEntries: this server has not seen ledger ${since} yet`);
    for (const { dataJson } of entries) {
      const record = dataJson.contract_data && (plain(dataJson.contract_data.val) as { [field: string]: Plain });
      if (record) found.set(record.key as string, record);
    }
    return found;
  }
}

const invoiceKey = (contract: string, key: string): string =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(contract).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Invoice'), bytes(key)]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  ).toXdr('base64');
