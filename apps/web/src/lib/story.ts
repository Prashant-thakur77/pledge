// Shared wording for the story pages, so the home page and the inner pages never disagree.
import labels from '../../../../eval/labels.json';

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

type Of<T> = [id: keyof T, name: string][];
export const KINDS = Object.entries(labels.frauds) as Of<typeof labels.frauds>;
/** The last three are models of what lenders can use today. */
export const SYSTEM_NAMES = labels.systems;
export const SYSTEMS = Object.keys(labels.systems) as (keyof typeof labels.systems)[];
export const percent = (n: number) => `${Number(n.toFixed(1))}%`;
