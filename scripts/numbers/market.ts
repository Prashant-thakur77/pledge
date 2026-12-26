// Prices, deals and what a financed invoice did on testnet.
import { costs, coverPool, giftCity, localPay, noteMarket, x402 } from './results.ts';
import { type Blocks, ranOn, swapSteps, table, tx } from './write.ts';

export const marketBlocks: Blocks = {
  note_market: () =>
    swapSteps(noteMarket.steps) +
    `\n\nThe second wallet paid ${noteMarket.trade.usdc_paid} USDC for ${noteMarket.trade.notes_bought} notes: ` +
    `${noteMarket.trade.price_usdc_per_note} USDC a note, ${noteMarket.trade.discount_to_face_pct}% below face. With ${noteMarket.invoice.days_to_due_at_trade} days to the due date, ` +
    `that price stands for a simple annual yield of ${noteMarket.trade.implied_simple_annual_yield_pct}%. The pool's own price before the trade was ` +
    `${noteMarket.trade.pool_price_before} (${noteMarket.trade.implied_simple_annual_yield_at_pool_price_pct}% a year); the buyer paid ${noteMarket.trade.paid_above_pool_price_pct}% above it, ` +
    `and the trade moved it to ${noteMarket.trade.pool_price_after}. Buying half the pool would have cost ${noteMarket.quote_for_half_the_pool.price_usdc_per_note} USDC a note.`,
  cover: () =>
    table(
      ['Step', 'Result', 'Transaction'],
      coverPool.steps.map((s: { step: string; outcome: string; hash?: string }) => [
        s.step,
        `\`${s.outcome}\``,
        s.hash ? tx(s.hash) : 'None. Refused in simulation, not sent',
      ]),
    ) +
    `\n\nThe buyer's first invoice, paid by its due date, set the rate for the second at ${coverPool.cover.rate_bps / 100}% of the cover, ` +
    `against ${coverPool.cover.new_buyer_rate_bps / 100}% for a buyer with no record. The claim paid ${coverPool.cover.paid_out_usdc} USDC; ` +
    `the buyer's late payment of ${coverPool.cover.recovered_usdc} USDC then reached the pool, and the underwriter took out ` +
    `${coverPool.underwriter.redeemed_usdc} USDC for the ${coverPool.underwriter.deposit_usdc} put in. ` +
    `Buyers from earlier claims still owed the pool ${coverPool.pool.owed_by_buyers_usdc} USDC, next to ${coverPool.pool.on_hand_usdc} on hand. ` +
    `Whoever arrives pays for a share of that debt, and whoever leaves before it is paid does not get it. Ran on ${ranOn(coverPool)}.`,
  local_pay: () =>
    swapSteps(localPay.steps) +
    `\n\nThe invoice was for ${localPay.invoice.rupees} rupees, ${localPay.invoice.owed_usdc} USDC at the register's rate of ` +
    `${localPay.invoice.register_rupees_per_usdc} rupees to the dollar. The payer spent ${localPay.payment.spent_local} ${localPay.local_token.code}, ` +
    `${localPay.payment.effective_local_per_usdc} to the dollar: ${localPay.payment.paid_above_pool_rate_pct}% above the pool's starting rate. ` +
    `${localPay.payment.returned_to_payer_local} of the ${localPay.payment.max_in_signed_local} the payer allowed came back in the same transaction. ` +
    (localPay.refusals_moved_money === 0
      ? `Neither refusal moved any money.`
      : `The refusals moved money in ${localPay.refusals_moved_money} cases.`),
  market_cost: () =>
    `On testnet, registering a signed Indian invoice cost ${costs.operations.register_india.fee_xlm.toFixed(3)} XLM in network fees ` +
    `and claiming it for a financier ${costs.operations.pledge.fee_xlm.toFixed(3)} XLM. A paid check costs ${x402.price_usdc} USDC; ` +
    `the agent that bought ${x402.payments} of them spent ${x402.agent_xlm_spent} XLM, because the payment service paid the network fee.`,
  market_deal: () => {
    const { usd_million, deals } = giftCity.total;
    const deal = Math.round((usd_million * 1_000) / deals) * 1_000;
    return (
      `The ${deals} deals on the platforms of GIFT City that quarter were worth about ${deal.toLocaleString('en-US')} US dollars each. One invoice sold twice costs a lender about that much. ` +
      `To give an example, a fee of 10 US dollars on that many deals all year would bring about ${(deals * 4 * 10).toLocaleString('en-US')}. ` +
      `That does not pay for a company. The first market can show that the register works, and larger lending has to follow.`
    );
  },
  gift_city: () =>
    table(
      ['Where the lender is from', 'Active lenders', 'Deals', 'Financed, million US dollars'],
      [
        ...giftCity.lenders.map((l: { from: string; active: number; deals: number; usd_million: number }) => [
          l.from,
          l.active,
          l.deals,
          l.usd_million.toFixed(2),
        ]),
        [
          '**Together**',
          `**${giftCity.total.active}**`,
          `**${giftCity.total.deals}**`,
          `**${giftCity.total.usd_million}**`,
        ],
      ],
    ),
};
