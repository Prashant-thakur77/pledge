// Every measured number on the site comes from these files.
import costs from '../../../../eval/results/costs.json';
import dataset from '../../../../eval/results/dataset.json';
import fraud from '../../../../eval/results/fraud.json';
import indexer from '../../../../eval/results/indexer.json';
import latency from '../../../../eval/results/latency.json';
import passkey from '../../../../eval/results/passkey.json';
import replay from '../../../../eval/results/replay.json';
import rs256 from '../../../../eval/results/rs256_cost.json';
import soak from '../../../../eval/results/soak.json';
import sample from '../../../../eval/results/testnet_sample.json';
import race from '../../../../eval/results/race.json';
import twoLenders from '../../../../eval/results/two_lenders.json';
import withdrawal from '../../../../eval/results/withdrawal.json';
import x402 from '../../../../eval/results/x402.json';
import signedBuild from '../../../../eval/results/signed_build.json';
import wasmMatch from '../../../../eval/results/wasm_match.json';
import accessKeys from '../../../../eval/results/access_keys.json';
import localPay from '../../../../eval/results/local_pay.json';
import noteMarket from '../../../../eval/results/note_market.json';
import notesVault from '../../../../eval/results/notes_vault.json';
import accountsLocal from '../../../../eval/results/accounts.json';
import accountsTestnet from '../../../../eval/results/accounts_testnet.json';
import cover from '../../../../eval/results/cover.json';
import hiddenSale from '../../../../eval/results/hidden_sale.json';
import privateRegister from '../../../../eval/results/private_register.json';
import priceGuard from '../../../../eval/results/price_guard.json';
// Published by a regulator, not measured here.
import giftCity from '../../../../eval/sources/gift_city.json';

export {
  accessKeys,
  accountsLocal,
  accountsTestnet,
  cover,
  localPay,
  noteMarket,
  notesVault,
  costs,
  dataset,
  fraud,
  giftCity,
  hiddenSale,
  indexer,
  latency,
  passkey,
  priceGuard,
  privateRegister,
  race,
  replay,
  rs256,
  sample,
  signedBuild,
  soak,
  twoLenders,
  wasmMatch,
  withdrawal,
  x402,
};
