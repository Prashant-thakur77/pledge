// What each step of this page does: it registers an invoice by a proof that hides its customer, looks for the
// customer in what the ledger kept, and tries to register the invoice again. The page beside this file only shows it.
import {
  type Evidence,
  type IndiaInvoice,
  fromBase64Url,
  fromHex,
  identifierHash,
  parseIndiaQr,
  toHex,
  utf8,
} from '@pledge/sdk';
import { CallError, type Wallet } from '@pledge/wallet';
import { Address } from '@stellar/stellar-sdk';
import { useRef, useState } from 'react';
import { useSteps } from '@/components/steps';
import { moment, money, short } from '@/lib/format';
import { callRegister, inTwoMonths, linkSeller, player, testInvoice } from '@/lib/play';
import { holds, keepBuyer, provePrivately, readBack } from '@/lib/private';
import { earlier, onceMore } from '@/lib/recover';
import { type Session, ready } from '@/lib/session';

export type Part = 'paper' | 'prove' | 'look' | 'open';
/** One value looked for in the transaction. */
export interface Search {
  what: string;
  shown: string;
  found: boolean;
}
/** The invoice on the ledger, and the proof that put it there. */
export interface Hidden {
  key: string;
  hash: string;
  proofBytes: number;
  proofSeconds: number;
}

export function useHiding(session?: Session) {
  const steps = useSteps<Part>();
  const { say, sent, did, step } = steps;
  const [paper, setPaper] = useState<{ document: string; invoice: IndiaInvoice }>();
  const [record, setRecord] = useState<Hidden>();
  const [kept, setKept] = useState<{ bytes: Uint8Array; hidden: Search[]; open: Search[] }>();
  const [refusal, setRefusal] = useState<string>();
  const seller = useRef<Wallet>(undefined);
  /** One for each invoice: the ledger may already have the first proof when a second one is made. */
  const secret = useRef<Uint8Array>(undefined);
  const evidence = useRef<Extract<Evidence, { tag: 'IndiaProof' }>>(undefined);
  const invoice = paper?.invoice;

  const get = step('paper', async () => {
    const s = ready(session);
    say('paper', 'Making an invoice and signing it with the TEST key');
    const made = await testInvoice(500 + Math.random() * 400);
    secret.current = crypto.getRandomValues(new Uint8Array(32));
    setPaper({ document: made.document, invoice: parseIndiaQr(made.document) });
    did('paper', 'The invoice is signed');
    say('paper', 'Opening a throwaway account for you, the seller');
    seller.current ??= await player(s, 'seller', false);
    did('paper', 'A throwaway account is open for you');
    say('paper', 'Linking your made-up tax number to the account');
    const { hash } = await linkSeller(s, seller.current, made.identifier);
    sent('paper', 'Linked your made-up tax number to the account, as a salted hash', hash);
  });

  const prove = step('prove', async () => {
    const s = ready(session);
    const start = performance.now();
    say('prove', 'Loading the prover');
    let last = 'Loading the prover…';
    const proof = await provePrivately(s, paper!.document, secret.current!, (text) => {
      if (text === last) return;
      last = text;
      did('prove', 'The prover is here');
      say('prove', 'Making the proof on this computer');
    });
    if (proof.tag !== 'IndiaProof') throw new Error('The prover gave something other than a proof.');
    evidence.current = proof;
    const proofSeconds = (performance.now() - start) / 1000;
    did('prove', `The proof took ${proofSeconds.toFixed(1)} seconds`);
    say('prove', 'The contract is checking the proof');
    const key = toHex(invoice!.key);
    // Before it is sent: without the secret nobody can ever be shown who the buyer is.
    keepBuyer(key, { id: invoice!.buyerGstin, secret: toHex(secret.current!) });
    const { hash } = await onceMore(
      1,
      () => earlier<Uint8Array>(s, invoice!.key, 'registered'),
      () =>
        callRegister<Uint8Array>(
          s,
          seller.current!,
          'register',
          { seller: seller.current!.address, evidence: proof, due: inTwoMonths() },
          [18],
        ),
    );
    sent('prove', 'Proof checked, invoice registered', hash);
    setRecord({ key, hash, proofBytes: proof.values[0].proof.length, proofSeconds });
  });

  const look = step('look', async () => {
    const s = ready(session);
    say('look', 'Asking Stellar’s server for the transaction');
    const bytes = await readBack(s, record!.hash);
    const claim = evidence.current!.values[0];
    const plainHash = identifierHash(fromHex(s.config.id_salt), invoice!.buyerGstin);
    const signature = paper!.document.trim().split('.')[2]!;
    const search = (what: string, shown: string, value: Uint8Array): Search => ({
      what,
      shown,
      found: holds(bytes, value),
    });
    setKept({
      bytes,
      hidden: [
        search('Your customer’s tax number', invoice!.buyerGstin, utf8(invoice!.buyerGstin)),
        search('The same number, hashed as the register hashes yours', short(toHex(plainHash), 12), plainHash),
        search('Your own tax number', invoice!.sellerGstin, utf8(invoice!.sellerGstin)),
        search('The invoice number', invoice!.documentNumber, utf8(invoice!.documentNumber)),
        search('The invoice reference number', short(invoice!.irn, 12), utf8(invoice!.irn)),
        search('The signature on the invoice', short(signature, 12), fromBase64Url(signature)),
      ],
      open: [
        search('The amount', money(invoice!.face, 'INR'), new Uint8Array(claim.total)),
        search(
          'The time of signing',
          moment(new Date(Number(invoice!.issued) * 1000).toISOString()),
          new Uint8Array(claim.issued),
        ),
        search('The invoice’s key in the register', short(record!.key, 12), fromHex(record!.key)),
        search(
          'Your account',
          short(seller.current!.address, 8),
          new Uint8Array(Address.fromString(seller.current!.address).toBuffer()),
        ),
      ],
    });
  });

  const again = step('open', async () => {
    const s = ready(session);
    say('open', 'Sending the whole QR code this time');
    try {
      await callRegister(s, seller.current!, 'register', {
        seller: seller.current!.address,
        evidence: { tag: 'IndiaQr', values: [utf8(paper!.document)] },
        due: inTwoMonths(),
      });
    } catch (e) {
      if (!(e instanceof CallError) || e.code !== 1) throw e;
      setRefusal(e.message);
      return;
    }
    throw new Error('The contract registered one invoice twice. That must never happen.');
  });

  const restart = () => {
    steps.reset();
    setPaper(undefined);
    setRecord(undefined);
    setKept(undefined);
    setRefusal(undefined);
  };

  return { steps, invoice, record, kept, refusal, get, prove, look, again, restart };
}
