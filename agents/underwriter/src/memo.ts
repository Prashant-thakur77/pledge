import { explorerLink } from '@pledge/sdk';
import type { Outcome } from './underwrite.ts';

const link = (hash: string) => `[${hash.slice(0, 8)}](${explorerLink('tx', hash)})`;

/** The credit memo: every decision with its reasons and what it cost. */
export function memo(outcomes: Outcome[], spent: { checks: number; advances: number }, date = new Date()): string {
  const accepted = outcomes.filter((o) => o.decision.accept).length;
  const lines = [
    '# Credit memo',
    '',
    `${date.toISOString().slice(0, 10)}. ${outcomes.length} applications, ${accepted} accepted. Stellar testnet, synthetic invoices.`,
    '',
    `Paid ${spent.checks} USDC for register checks and advanced ${spent.advances} USDC.`,
  ];
  for (const { application: a, decision, payment, financed, key } of outcomes) {
    lines.push('', `## ${decision.accept ? 'Accept' : 'Decline'}: ${a.name}`, '', `Asked for ${a.advance} USDC.`, '');
    lines.push(...decision.reasons.map((r) => `- ${r}`));
    if (key) lines.push(`- Register key \`${key.slice(0, 16)}\`.`);
    if (payment) lines.push(`- Check paid with ${payment.usdc} USDC in ${link(payment.hash)}.`);
    if (financed && 'hash' in financed)
      lines.push(`- Invoice taken and ${financed.advance} USDC advanced in ${link(financed.hash)}.`);
    if (financed && 'refused' in financed) lines.push(`- Not financed: ${financed.refused}`);
    if (financed && 'unsure' in financed)
      lines.push(`- Not known if it was financed, so the advance counts as spent: ${financed.unsure}`);
  }
  return `${lines.join('\n')}\n`;
}
