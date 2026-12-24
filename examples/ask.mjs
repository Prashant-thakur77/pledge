// Asks the register on testnet who holds an invoice. Needs one package, no key and no account:
//   npm install @stellar/stellar-sdk
//   node ask.mjs [key]
import { contract } from '@stellar/stellar-sdk';

const register = await contract.Client.from({
  contractId: 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
});

// The key of an Indian e-invoice is the SHA-256 of 'IN:' and its IRN in lower case.
const key = Buffer.from(process.argv[2] ?? '214ed47eaa300cb01f0232ae37516563c3be976d8393bbb7de305c2bbd88f24e', 'hex');
const { result: record } = await register.record({ key });

const STATUS = ['free', 'financed', 'partly paid', 'paid', 'disputed', 'released', 'cancelled'];
console.log(record ? `${STATUS[record.status]}, owner: ${record.owner ?? 'nobody'}` : 'not in the register');
