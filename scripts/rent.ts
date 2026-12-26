// Lists how long the entries that the demo depends on stay live on the ledger, and pays the rent of those with less
// than `days` left. Anyone may pay, so a new test account does. An entry whose rent runs out is not lost: the next
// transaction that needs it restores it. Paying ahead only keeps that cost away from a visitor.
// Usage: node scripts/rent.ts [local|testnet] [days] [--pay]
import { Contract, xdr } from '@stellar/stellar-sdk';
import { fromHex, utf8 } from '@pledge/sdk';
import { address, bytes } from './lib/contract.ts';
import { loadDeployment } from './lib/deployment.ts';
import { Net, codeKey, networkArg } from './lib/net.ts';

const net = new Net(networkArg());
const d = loadDeployment(net.name);
const days = Number(process.argv.slice(3).find((a) => /^\d+$/.test(a)) ?? 120);

const dataKey = (contract: string, name: string, value: xdr.ScVal) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Contract(contract).address().toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), value]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

const same = (a: xdr.LedgerKey, b: xdr.LedgerKey) => a.toXDR('base64') === b.toXDR('base64');

const lenders = Object.entries(d.lenders ?? {}).flatMap(([kind, ids]) =>
  ids.map((id, i): [string, string] => [`lending app ${kind} ${'AB'[i]}`, id]),
);
const contracts = (
  [
    ['register', d.registry],
    ['mock price feed', d.mock_oracle],
    ['price guard', d.price_guard],
    ['notes', d.notes],
    ['vault', d.vault],
    ['passport', d.passport],
    ['cover', d.cover],
    ['local pay', d.local_pay],
    ['passkey verifier', d.smart_account.webauthn_verifier],
    ...lenders,
  ] as [name: string, id: string | undefined][]
).filter((c): c is [string, string] => !!c[1]);

const watched = new Map<string, xdr.LedgerKey>([
  ['code of a passkey account', codeKey(fromHex(d.smart_account.wasm_hash))],
  ...(d.note_wasm_hash ? [['code of a note', codeKey(fromHex(d.note_wasm_hash))] as const] : []),
  ...d.gov_keys.map(({ kid, issuer }): [string, xdr.LedgerKey] => [
    `${issuer} key ${kid.slice(0, 8)}`,
    dataKey(d.registry, 'GovKey', bytes(utf8(kid))),
  ]),
  ...contracts
    .filter(([name]) => /vault|cover|lending/.test(name))
    .map(([name, id]): [string, xdr.LedgerKey] => [`cash of ${name}`, dataKey(d.tokens.USDC, 'Balance', address(id))]),
]);
for (const [name, id] of contracts) {
  const [instance, code] = await net.entriesOf(id);
  watched.set(name, instance);
  // Some contracts run the same code.
  if (![...watched.values()].some((k) => same(k, code))) watched.set(`code of ${name}`, code);
}

const show = async () => {
  const left = await net.daysLeft([...watched.values()]);
  [...watched.keys()].forEach((name, i) => {
    const n = left[i];
    console.log(`${name.padEnd(28)} ${n === undefined ? 'missing' : n < 0 ? 'archived' : `${n.toFixed(1)} days`}`);
  });
  return [...watched.values()].filter((_, i) => left[i] !== undefined && left[i]! < days - 1);
};

const short = await show();
if (process.argv.includes('--pay') && short.length > 0) {
  const payer = await net.fundedKey();
  for (let i = 0; i < short.length; i += 8) await net.rent(payer, short.slice(i, i + 8), days);
  console.log(`\nPaid for ${short.length} entries.\n`);
  await show();
}
