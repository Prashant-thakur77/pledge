// The fraud test: what each way of checking caught, and whom it stopped.
import labels from '../../eval/labels.json' with { type: 'json' };
import { dataset, fraud, sample } from './results.ts';
import { type Blocks, n, pct, table } from './write.ts';

export const KINDS = Object.entries(labels.frauds);
export const SYSTEMS = Object.entries(labels.systems).reverse();
export function fraudTable(month: string, systems = SYSTEMS) {
  const s = fraud.months[month].systems;
  return table(
    ['', ...systems.map(([, name]) => name)],
    [
      ['**Honest requests stopped**', ...systems.map(([id]) => `**${pct(s[id].false_block_percent)}**`)],
      ['**All fraud caught**', ...systems.map(([id]) => `**${pct(s[id].caught_percent)}**`)],
      ...KINDS.map(([kind, name]) => [name, ...systems.map(([id]) => pct(s[id].by_kind[kind].percent))]),
    ],
  );
}
export const feb = fraud.months['202402'];
export const signed = feb.systems.pledge_signed;
export const warned = feb.systems.pledge_signed_with_warning;

export const fraudBlocks: Blocks = {
  fraud: () =>
    `${n(feb.requests)} requests: ${n(feb.honest)} honest ones from February 2024 and ${n(fraud.frauds_per_kind)} of each fraud.\n\n${fraudTable('202402')}`,
  fraud_january: () =>
    `${n(fraud.months['202401'].requests)} requests, ${n(fraud.months['202401'].honest)} of them honest.\n\n${fraudTable('202401')}`,
  exact: () =>
    `An exact fingerprint of seller, buyer, number, date and amount caught ${pct(feb.systems.b2_exact.caught_percent)} of the fraud. ` +
    `It stopped ${n(feb.systems.b2_exact.false_blocks)} honest requests.`,
  weak: () =>
    `- With a signed invoice, PLEDGE missed ${n(signed.missed)} of ${n(signed.caught + signed.missed)} frauds. All of them were second genuine invoices for one sale, or sales that never happened, with genuine papers.\n` +
    `- Warning about similar invoices raises the share caught from ${pct(signed.caught_percent)} to ${pct(warned.caught_percent)}, but the warning also appears on ${pct(warned.false_block_percent)} of honest requests. The site shows the warning to financiers. The contract does not act on it.\n` +
    `- Without a government signature, as in Brazil, PLEDGE alone caught ${pct(feb.systems.pledge_access_key.caught_percent)}. The simpler fingerprint of similar invoices caught ${pct(feb.systems.b2_similar.caught_percent)}, and stopped ${pct(feb.systems.b2_similar.false_block_percent)} of honest requests. ` +
    `With the warning, PLEDGE refused or flagged ${pct(feb.systems.pledge_access_key_with_warning.caught_percent)} of the fraud and refused no honest request; it flagged ${pct(feb.systems.pledge_access_key_with_warning.false_block_percent)} of them for a second look. That is the setup to use in Brazil, if financiers act on the warning.\n` +
    `- The company lien search caught more fraud than any other method. It also stopped ${pct(feb.systems.b1.false_block_percent)} of honest requests.`,
  interval: () =>
    `No honest request was stopped in ${n(feb.honest)}. With 95% confidence the true rate is below ${signed.false_block_interval[1]}%.`,
  dataset: () =>
    table(
      ['Month', 'Invoices', 'Companies', 'Used in the test', 'Total value'],
      Object.entries<{ invoices: number; issuers: number; usable_invoices: number; total_brl: number }>(
        dataset.months,
      ).map(([m, v]) => [
        `${m.slice(0, 4)}-${m.slice(4)}`,
        n(v.invoices),
        n(v.issuers),
        n(v.usable_invoices),
        `R$ ${(v.total_brl / 1e9).toFixed(2)} billion`,
      ]),
    ),
  glance: () => {
    const caught = (kind: string) => `**${pct(signed.by_kind[kind].percent)}** of ${n(fraud.frauds_per_kind)}`;
    return (
      table(
        ['Signed invoices, sent to the compiled contract', 'Refused'],
        [
          ['The same invoice sold a second time', caught('sold_twice')],
          ['The amount raised before the first sale', caught('raised_before_sale')],
          ['A forged invoice with a valid number: the government never signed it', caught('invented_valid_key')],
          ['A sale that never happened, with genuine papers: PLEDGE cannot see it', caught('collusion')],
          ['**Honest requests**', `**${n(signed.false_blocks)}** of ${n(feb.honest)}`],
        ],
      ) +
      `\n\nThe test had ${KINDS.length} kinds of fraud, ${n(fraud.frauds_per_kind)} of each. PLEDGE stopped every case of ${KINDS.filter(([k]) => signed.by_kind[k].percent === 100).length} kinds and none of the other ${KINDS.filter(([k]) => signed.by_kind[k].percent === 0).length}: ` +
      'a sale that never happened, and a second genuine invoice for one sale.'
    );
  },
  sample: () =>
    `${n(sample.requests)} requests from ${n(sample.sellers)} companies were sent to testnet: ${n(sample.financed)} were financed and ${n(sample.refused)} refused. ` +
    `${n(sample.same_decision)} decisions matched the local run and ${n(sample.different)} differed. Requests lost to network errors: ${sample.incomplete} groups.`,
};
