// What a transaction that failed on the ledger says about who refused it. A simulation of it had passed.
import { xdr } from '@stellar/stellar-sdk';
import { expect, it } from 'vitest';
import { codeOf, usedBefore } from '../src/index.ts';
import { auth, event, refused, symbol, used } from './events.ts';
import refusals from './refusals.json' with { type: 'json' };

const [REGISTRY, FEED] = [refusals[0]!.contract, refusals[1]!.contract];
const unapproved = auth(REGISTRY, xdr.ScErrorCode.scecInvalidAction);
const failed = (...diagnosticEventsXdr: xdr.DiagnosticEvent[]) => ({ diagnosticEventsXdr });

it('names the contract and its code, from events recorded on testnet and the figures the ledger adds after them', () => {
  const metrics = event(null, [symbol('core_metrics'), symbol('cpu_insn')]);
  for (const { what, contract, code, events } of refusals) {
    const recorded = events.map((e) => xdr.DiagnosticEvent.fromXdr(e, 'base64'));
    expect(codeOf(failed(...recorded, metrics)), what).toMatchObject({ contract, code });
  }
});

it('leaves out an error that a contract dealt with, and one that another contract replaced with its own', () => {
  const call = event(REGISTRY, [symbol('fn_call')]);
  const answered = event(REGISTRY, [symbol('fn_return')]);
  // One of the price sources was silent. The invoice was taken all the same.
  expect(codeOf(failed(call, refused(FEED, 7), answered, call, refused(REGISTRY, 2)))).toMatchObject({ code: 2 });
  expect(codeOf(failed(call, refused(FEED, 7), answered))).toBeUndefined();
  expect(codeOf(failed(call, refused(FEED, 7), refused(REGISTRY, 14)))).toMatchObject({ contract: REGISTRY, code: 14 });
});

it('finds the code of an account that did not approve, under the general error of the network', () => {
  const said = failed(refused(FEED, 7), unapproved);
  expect(codeOf(said)).toMatchObject({ contract: FEED, code: 7 });
  expect(codeOf(failed(unapproved))).toBeUndefined();
  expect(codeOf({ status: 'NOT_FOUND' } as never)).toBeUndefined();
});

it('knows an approval that was used before', () => {
  expect(usedBefore(failed(used(REGISTRY)))).toBe(true);
  expect(usedBefore(failed(unapproved, refused(REGISTRY, 2)))).toBe(false);
  expect(usedBefore({ status: 'FAILED' } as never)).toBe(false);
});
