// What `pledge-check` answers. Reading the register is free and needs no key or account.
import { fromHex, toHex, utf8 } from './bytes.ts';
import { checkIndiaQr } from './check.ts';
import { DocumentError, indiaKey, parseChave } from './documents.ts';
import { meaningOf } from './errors.ts';
import type { Record as InvoiceRecord } from './generated/types.ts';
import type { Registry } from './registry.ts';

export const HELP = `Asks the PLEDGE register on Stellar testnet whether invoices were financed already.

  pledge-check <invoice>...        or one invoice per line on standard input
  --json         one JSON object per line
  --allow-test   do not stop at invoices signed with a TEST key

An invoice is the text of its signed QR code or its IRN (India), its NF-e access key
(Brazil), or "key:" and its key in the register. The signature of a QR code is
checked here. The register is asked for a hash, so no document leaves this machine.

Ends with 0 if nobody holds any of them, 1 if one is taken, closed, not genuine or signed with
a TEST key, and 2 if one got no answer. A number alone (IRN, access key) is not proof: anyone
can type one. Only a signed QR code shows here that the invoice is genuine.`;

export type Answer = 'free' | 'not registered' | 'financed' | 'disputed' | 'closed' | 'refused' | 'no answer';
export interface Finding {
  invoice: string;
  answer: Answer;
  key?: string;
  about?: string;
  /** Signed with a key made for demonstrations. Anyone can make such an invoice. Missing if nothing is known about its proof. */
  test?: boolean;
  /** What the register had as proof: 0 nothing, 1 the buyer's word, 2 a number checked by its digits, 3 a government signature. */
  level?: number;
}

/** By the number of its status in the register. */
const ANSWERS: Answer[] = ['free', 'financed', 'financed', 'closed', 'disputed', 'closed', 'closed'];
const ENDS: Record<Answer, number> = {
  free: 0,
  'not registered': 0,
  financed: 1,
  disputed: 1,
  closed: 1,
  refused: 1,
  'no answer': 2,
};

const PROOF = [
  'nobody checked its amount',
  'its buyer confirmed it',
  'its number was checked, not its amount',
  'a government signed it',
];

type Reader = Pick<Registry, 'record' | 'gov_key'>;

export async function find(text: string, register: Reader, now?: number): Promise<Finding> {
  const invoice = text.length > 24 ? `${text.slice(0, 12)}…${text.slice(-6)}` : text;
  let key: Uint8Array;
  let about: string | undefined;
  let test: boolean | undefined;
  let scanned = false;
  try {
    if (text.includes('.')) {
      const checked = await checkIndiaQr(
        text,
        async (kid) => (await register.gov_key({ kid: utf8(kid) })).result ?? undefined,
        now,
      );
      if (!checked.ok) return { invoice, answer: 'refused', about: meaningOf(checked.code)!.message };
      const { documentNumber, face } = checked.invoice;
      key = checked.invoice.key;
      ({ test } = checked);
      scanned = true;
      about = `${documentNumber}, ${face / 100n}.${String(face % 100n).padStart(2, '0')} INR, ${test ? 'signed with a TEST key, so it is not a real invoice' : 'signed by the government'}`;
    } else if (/^key:[0-9a-f]{64}$/i.test(text)) {
      key = fromHex(text.slice(4).toLowerCase());
    } else {
      // An IRN looks like a key, but sending it as one would show it to the server.
      key = /^[0-9a-f]{64}$/i.test(text) ? indiaKey(text.toLowerCase()) : parseChave(text).key;
    }
    const record: InvoiceRecord | null | undefined = (await register.record({ key })).result;
    if (record && !scanned) {
      test = record.test_key;
      about = test ? 'registered with a TEST key, so it is not a real invoice' : `registered: ${PROOF[record.level]}`;
    } else if (!scanned) about = 'a number alone is not proof; give the signed QR text to check the invoice itself';
    return {
      invoice,
      answer: record ? (ANSWERS[record.status] ?? 'closed') : 'not registered',
      key: toHex(key),
      about,
      ...(test !== undefined && { test }),
      ...(record && { level: record.level }),
    };
  } catch (e) {
    if (e instanceof DocumentError) {
      // Text that is no kind of number was taken for an access key only because nothing else was left.
      const strange = !text.includes('.') && !/^[\dA-Z\s]{30,}$/.test(text);
      return {
        invoice,
        answer: 'refused',
        about: strange
          ? 'This is not a signed QR text, an IRN (64 characters, 0-9 and a-f) or an access key (44 digits).'
          : e.message,
      };
    }
    return { invoice, answer: 'no answer', about: 'Nobody answered. Try again in a minute.' };
  }
}

/** Runs the command and gives its exit code. */
export async function run(
  args: string[],
  input: () => Promise<string>,
  register: Reader,
  print: (line: string) => void,
): Promise<number> {
  if (args.some((a) => a === '--help' || a === '-h')) {
    print(HELP);
    return 0;
  }
  const json = args.includes('--json');
  const allowTest = args.includes('--allow-test');
  const unknown = args.find((a) => a.startsWith('--') && a !== '--json' && a !== '--allow-test');
  if (unknown) {
    print(`There is no option ${unknown}.\n\n${HELP}`);
    return 2;
  }
  const given = args.filter((a) => !a.startsWith('--'));
  const invoices = (given.length ? given : (await input()).split('\n')).map((t) => t.trim()).filter(Boolean);
  if (!invoices.length) {
    print(HELP);
    return 2;
  }
  let end = 0;
  for (const text of invoices) {
    const found = await find(text, register);
    end = Math.max(end, ENDS[found.answer], Number(!!found.test && !allowTest));
    print(
      json ? JSON.stringify(found) : [found.answer.padEnd(14), found.invoice, found.about].filter(Boolean).join('  '),
    );
  }
  return end;
}
