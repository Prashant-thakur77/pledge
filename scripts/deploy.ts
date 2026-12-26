// Deploys the registry and everything it needs, then writes the deployment file.
// Usage: node scripts/deploy.ts local|testnet
import { createPublicKey } from 'node:crypto';
import { Address, Asset, Keypair, Operation, nativeToScVal, xdr, StrKey } from '@stellar/stellar-sdk';
import { Client, type Config, type Feed, type GovKey, sha256, toHex, utf8 } from '@pledge/sdk';
import { saveDeployment } from './lib/deployment.ts';
import { loadKeys } from './lib/keys.ts';
import { Net, call, networkArg, networks, read, wasm } from './lib/net.ts';

const CIRCLE = {
  USDC: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  EURC: 'GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO',
};
const REFLECTOR_FX = 'CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W';
const DAY = 86_400n;

/** Fixed demonstration rates in USD with 14 decimals. Not market prices. */
const MOCK_RATES = { INR: 1_110_000_000_000n, BRL: 17_300_000_000_000n, EUR: 110_000_000_000_000n };

const name = networkArg();
const net = new Net(name);
const keys = loadKeys(name);
const deployer = keys.account('deployer');
const address = (role: Parameters<typeof keys.account>[0]) => keys.account(role).publicKey();
const modulus = (pem: string | Buffer) =>
  new Uint8Array(Buffer.from(createPublicKey(pem).export({ format: 'jwk' }).n!, 'base64url'));

console.log(`Deploying to ${name} as ${deployer.publicKey()}`);
for (const role of ['deployer', 'binder', 'arbiter', 'steward'] as const) await net.fund(keys.account(role));

// The steward is a 2-of-3 account: no single key can propose a change.
const steward = keys.account('steward');
const account = await net.server.getAccountEntry(steward.publicKey());
if (account.signers.length === 0) {
  await net.submit(
    steward,
    ...(['steward2', 'steward3'] as const).map((role) =>
      Operation.setOptions({ signer: { ed25519PublicKey: address(role), weight: 1 } }),
    ),
    Operation.setOptions({ masterWeight: 1, lowThreshold: 2, medThreshold: 2, highThreshold: 2 }),
  );
}

// Locally there is no Circle, so a local issuer stands in for it.
let issuers = CIRCLE;
if (name === 'local') {
  const issuer = await net.fund(keys.account('issuer'));
  issuers = { USDC: issuer.publicKey(), EURC: issuer.publicKey() };
}
const USDC = await net.assetContract(deployer, new Asset('USDC', issuers.USDC));
const EURC = await net.assetContract(deployer, new Asset('EURC', issuers.EURC));

const mockOracle = await net.deploy(deployer, wasm('mock_oracle'), [
  Address.fromString(deployer.publicKey()).toScVal(),
]);
for (const [code, price] of Object.entries(MOCK_RATES)) {
  // Testnet has live rates for everything except the rupee.
  if (name === 'testnet' && code !== 'INR') continue;
  const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(code)]);
  await net.submit(deployer, call(mockOracle, 'set_fixed', asset, nativeToScVal(price, { type: 'i128' })));
}
const mock: Feed = { oracle: mockOracle, decimals: 14, second: null, mock: true };
const live: Feed = name === 'testnet' ? { ...mock, oracle: REFLECTOR_FX, mock: false } : mock;

const published = JSON.parse(read('fixtures/in/keys.json').toString()).keys as {
  file: string;
  kid: string;
  issuer: string;
  from: string;
  to: string;
}[];
const seconds = (date: string) => BigInt(Date.parse(date) / 1000);
const govKeys: GovKey[] = [
  ...published.map((k) => ({
    kid: utf8(k.kid),
    issuer: utf8(k.issuer),
    modulus: modulus(read(`fixtures/in/keys/${k.file}`)),
    not_before: seconds(k.from),
    not_after: seconds(k.to),
    test: false,
  })),
  {
    kid: utf8('TEST-PLEDGE-1'),
    issuer: utf8('TEST'),
    modulus: modulus(keys.testInvoiceKey),
    not_before: seconds('2024-01-01'),
    not_after: seconds('2028-01-01'),
    test: true,
  },
];

const salt = sha256(utf8(process.env.ID_HASH_SALT || `pledge-${name}-demo`));
const config: Config = {
  steward: steward.publicKey(),
  binder: address('binder'),
  arbiter: address('arbiter'),
  mock_binder: true,
  id_salt: salt,
  feeds: new Map([
    ['BRL', live],
    ['EUR', live],
    ['INR', mock],
  ]),
  // The ledger refuses a map whose keys are out of order. Addresses sort by their bytes, not by their letters.
  tokens: new Map(
    (
      [
        [EURC, { currency: 'EUR', decimals: 7 }],
        [USDC, { currency: 'USD', decimals: 7 }],
      ] as [string, { currency: string; decimals: number }][]
    ).sort(([a], [b]) => Buffer.compare(StrKey.decodeContract(a), StrKey.decodeContract(b))),
  ),
  advance_bps: 8000,
  max_price_age: 1800n,
  max_deviation_bps: 500,
  price_rounds: 3,
  timelock: 2n * DAY,
};

const code = wasm('pledge_registry');
const { spec } = new Client({
  contractId: mockOracle,
  rpcUrl: networks[name].rpcUrl,
  networkPassphrase: net.passphrase,
  allowHttp: name === 'local',
});
const registry = await net.deploy(deployer, code, spec.funcArgsToScVals('__constructor', { config, keys: govKeys }));
// Keeps the code and the instance live for about 60 days without visitors.
await net.rent(deployer, await net.entriesOf(registry), 60);

// Passkey accounts run shared, published contracts, which testnet already
// has. A local network gets a copy of the same code.
let passkeys = {
  wasm_hash: 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1',
  webauthn_verifier: 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F',
};
if (name === 'local') {
  const testnet = new Net('testnet').server;
  const verifier = await testnet.getContractWasmByContractId(passkeys.webauthn_verifier);
  const wasm_hash = (
    await net.upload(deployer, Buffer.from(await testnet.getContractWasmByHash(passkeys.wasm_hash, 'hex')))
  ).toString('hex');
  // The passkey kit signs deployments as this shared account, which must exist.
  await net.fund(Keypair.fromPublicKey('GAAH4OT36RRCCAGKARGPN2HLHT2NOBVFHO4GUHA6CF7UKQ4MMV24WQ4N'));
  passkeys = { wasm_hash, webauthn_verifier: await net.deploy(deployer, Buffer.from(verifier)) };
}
const { sequence } = await net.server.getLatestLedger();

saveDeployment({
  network: name,
  passphrase: net.passphrase,
  deployed_at: new Date().toISOString(),
  ledger: sequence,
  registry,
  wasm_hash: toHex(sha256(new Uint8Array(code))),
  mock_oracle: mockOracle,
  reflector_fx: name === 'testnet' ? REFLECTOR_FX : null,
  tokens: { USDC, EURC },
  usdc_issuer: issuers.USDC,
  roles: {
    deployer: deployer.publicKey(),
    steward: steward.publicKey(),
    binder: config.binder,
    arbiter: config.arbiter,
  },
  id_salt: toHex(salt),
  smart_account: passkeys,
  gov_keys: govKeys.map((k) => ({
    kid: new TextDecoder().decode(k.kid),
    issuer: new TextDecoder().decode(k.issuer),
    test: k.test,
  })),
});
console.log(`Registry ${registry}`);
