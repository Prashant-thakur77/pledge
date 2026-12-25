// Shared wording for the story pages, so the home page and the inner pages never disagree.
export const LADDER = [
  {
    level: 3,
    name: 'Government signed',
    proof:
      'The contract checks the tax authority’s RSA signature over seller, buyer, date and amount. An export invoice does not name the buyer abroad.',
    where: 'India e-invoice',
  },
  {
    level: 2,
    name: 'Valid document number',
    proof:
      'The contract checks the access key’s structure and check digit, and that its issuer is this seller. The amount is the seller’s word.',
    where: 'Brazil NF-e',
  },
  {
    level: 1,
    name: 'Buyer confirmed',
    proof: 'The buyer signs for the debt with their own account.',
    where: 'Any country',
  },
  {
    level: 0,
    name: 'Unverified',
    proof: 'Only the seller’s word. Every such invoice counts towards the seller’s public total.',
    where: 'Last resort',
  },
];

export const KINDS = [
  ['sold_twice', 'Same invoice sold twice'],
  ['sold_after_part_payment', 'Sold again after a part payment'],
  ['raised_and_resold', 'Resold with a higher amount'],
  ['raised_before_sale', 'Amount raised before the first sale'],
  ['renumbered', 'Copy with a changed number'],
  ['invented', 'Forged, invalid number'],
  ['invented_valid_key', 'Forged, valid number'],
  ['reissued', 'Same sale, second genuine invoice'],
  ['collusion', 'Fake sale, genuine papers'],
] as const;
export const SYSTEMS = ['pledge_signed', 'pledge_access_key', 'b2_number', 'b2_similar', 'b1'] as const;
/** The last three are models of what lenders can use today. */
export const SYSTEM_NAMES: Record<(typeof SYSTEMS)[number], string> = {
  pledge_signed: 'PLEDGE, signed',
  pledge_access_key: 'PLEDGE, document number',
  b2_number: 'Shared list of sellers and numbers',
  b2_similar: 'Fingerprint of similar invoices',
  b1: 'Company lien search',
};
export const percent = (n: number) => `${Number(n.toFixed(1))}%`;
