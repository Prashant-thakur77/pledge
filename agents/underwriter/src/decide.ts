// The credit rules. They are fixed and written down, so the same facts always
// give the same decision.
import { Level } from '@pledge/sdk';

export interface Application {
  /** How the memo calls it. */
  name: string;
  /** Account that asks for the advance. */
  seller: string;
  /** Text of the signed QR code. */
  document: string;
  /** In USDC. */
  advance: number;
}

export interface Facts {
  /** Set when the contract refused the document, with its reason. */
  documentRefused?: string;
  /** Whether the tax number on the document is linked to the applicant. */
  sellerMatches?: boolean;
  check?: {
    registered: boolean;
    free: boolean;
    status: string;
    level: number | null;
    currency: string | null;
    exposure_bucket: string | null;
  };
  /** Set when the agent could not or would not pay for the check. */
  unpaid?: string;
  /** The most the contract allows, in USDC. */
  maxAdvance?: number;
  dueInDays?: number;
  /** Set when something it had to know did not come back. */
  unread?: string;
  /** What the passport contract has counted for the buyer on financed invoices. Free to read. */
  buyerRecord?: {
    financed: number;
    paid_by_due: number;
    overdue: number;
    late_now: number;
    paid_late: number;
    disputed: number;
  };
}

export interface Rules {
  minLevel: Level;
  minDays: number;
  /** The largest share of a buyer's financed invoices that may have been seen overdue or disputed. */
  maxLateShare?: number;
}

export interface Decision {
  accept: boolean;
  reasons: string[];
}

export function decide(a: Application, f: Facts, rules: Rules): Decision {
  const no = (reason: string): Decision => ({ accept: false, reasons: [reason] });
  // Not knowing is no reason to pay, and no reason to call a document false.
  if (f.unread) return no(`The ledger did not answer, so nothing was decided: ${f.unread}`);
  // Each question only makes sense if the one before it was answered well.
  if (f.documentRefused) return no(`The contract refused the document: ${f.documentRefused}`);
  if (f.sellerMatches === false) return no('The tax number on the document is not linked to this seller.');
  if (!f.check) return no(`The register was not checked: ${f.unpaid ?? 'no answer'}`);
  if (!f.check.registered)
    return no('The invoice is not in the register, so nobody can tell whether it was sold before.');
  if (!f.check.free) return no(`The invoice is not free. Its status is ${f.check.status}.`);

  const against: string[] = [];
  const level = f.check.level ?? Level.Unverified;
  if (level < rules.minLevel) against.push(`The proof is level ${level}. The rules ask for ${rules.minLevel} or more.`);
  if (f.maxAdvance === undefined) against.push('The contract gave no limit for the advance.');
  else if (a.advance > f.maxAdvance)
    against.push(`The seller asks for ${a.advance} USDC. The contract allows ${f.maxAdvance.toFixed(2)}.`);
  if (f.dueInDays !== undefined && f.dueInDays < rules.minDays)
    against.push(`The invoice is due in ${Math.floor(f.dueInDays)} days.`);
  const record = f.buyerRecord;
  if (record && record.late_now > 0)
    against.push(
      `The buyer has ${record.late_now} overdue ${record.late_now === 1 ? 'invoice' : 'invoices'} that nobody has seen paid.`,
    );
  // An invoice both overdue and disputed counts in both; the record does not say which overlap.
  const late = record ? Math.min(record.overdue + record.disputed, record.financed) : 0;
  if (
    record &&
    record.financed > 0 &&
    rules.maxLateShare !== undefined &&
    late / record.financed > rules.maxLateShare
  ) {
    against.push(
      `The buyer was late or disputed on ${late} of ${record.financed} financed invoices. The rules allow ${Math.round(rules.maxLateShare * 100)}%.`,
    );
  }
  if (against.length) return { accept: false, reasons: against };
  return {
    accept: true,
    reasons: [
      `Proof level ${level}, and free to finance.`,
      `The advance is within the contract's limit of ${f.maxAdvance!.toFixed(2)} USDC.`,
      f.check.exposure_bucket === '0'
        ? `The seller has no unproven debts in ${f.check.currency} in the register.`
        : `The seller has unproven debts of ${f.check.exposure_bucket} ${f.check.currency}.`,
      !record
        ? 'No payment record was read.'
        : record.financed === 0
          ? 'The buyer has no payment record yet.'
          : `The buyer paid ${record.paid_by_due} of ${record.financed} financed invoices by the due date.`,
    ],
  };
}
