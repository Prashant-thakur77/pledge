// The circuit against a seller who tries to prove what the government did not
// sign. Each attack starts from the inputs of an honest proof.
import { createSign, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Noir, type InputMap } from '@noir-lang/noir_js';
import { DocumentError, fromHex, identifierHash, sha256, toHex, utf8 } from '@pledge/sdk';
import { describe, expect, it } from 'vitest';
import { circuit } from '../src/circuit.ts';
import { circuitInputs } from '../src/inputs.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const modulus = new Uint8Array(Buffer.from(publicKey.export({ format: 'jwk' }).n!, 'base64url'));
const secrets = { modulus, sellerSalt: new Uint8Array(32).fill(1), buyerSalt: new Uint8Array(32).fill(2) };
const noir = new Noir(circuit);

const [SELLER, BUYER, IRN] = ['29AAAAA0000A1ZT', '27BBBBB0000B1ZT', 'ab'.repeat(32)];
const invoice = {
  SellerGstin: SELLER,
  BuyerGstin: BUYER,
  DocNo: 'INV/1',
  DocTyp: 'INV',
  DocDt: '10/12/2026',
  TotInvVal: 5000 as unknown,
  ItemCnt: 1,
  MainHsnCode: '9983',
  Irn: IRN,
  IrnDt: '2026-12-10 10:00:00',
};
const b64 = (t: string) => Buffer.from(t).toString('base64url');

/** What the government would sign for these fields. `edit` changes the text before it is signed. */
function sign(fields: object = {}, kid = 'K', edit = (data: string) => data): string {
  const data = edit(JSON.stringify({ ...invoice, ...fields }));
  const text = `${b64(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }))}.${b64(JSON.stringify({ iss: 'TEST', data }))}`;
  return `${text}.${createSign('RSA-SHA256').update(text).sign(privateKey).toString('base64url')}`;
}

type Inputs = InputMap & {
  signed: number[];
  signature: number[];
  dot: number;
  blocks: number;
  at: { [name: string]: number };
  key: string[];
  seller_ref: string[];
  buyer_ref: string[];
  total: string;
  issued: string;
};
const honest = (token = sign()) => circuitInputs(token, secrets).inputs as Inputs;
const solves = (inputs: InputMap) =>
  noir.execute(inputs).then(
    () => true,
    () => false,
  );
const hex = (text: string) => `0x${Buffer.from(text).toString('hex')}`;
const halves = (hash: Uint8Array) => [`0x${toHex(hash.subarray(0, 16))}`, `0x${toHex(hash.subarray(16))}`];
const payload = (i: Inputs) =>
  Buffer.from(
    Buffer.from(i.signed)
      .toString('latin1')
      .slice(i.dot + 1)
      .split('\x80')[0]!,
    'base64url',
  ).toString('latin1');

/**
 * The inputs of a signed document that is not an invoice the circuit accepts:
 * its text and signature, with everything else from an honest invoice.
 */
function disguised(token: string, twin: string): Inputs {
  const [header, body, signature] = token.split('.') as [string, string, string];
  const text = Buffer.from(`${header}.${body}`);
  const blocks = Math.ceil((text.length + 9) / 64);
  const signed = Buffer.alloc(704);
  text.copy(signed);
  signed[text.length] = 0x80;
  signed.writeUInt32BE(8 * text.length, 64 * blocks - 4);
  return { ...honest(twin), signed: [...signed], blocks, signature: [...Buffer.from(signature, 'base64url')] };
}

/** Where the fields of a disguised document really are. */
function positions(i: Inputs): Inputs['at'] {
  const text = payload(i);
  const names = {
    seller: 'SellerGstin',
    buyer: 'BuyerGstin',
    kind: 'DocTyp',
    total: 'TotInvVal',
    irn: 'Irn',
    issued: 'IrnDt',
  };
  const found = Object.entries(names).map(([k, name]) => [k, text.indexOf(`\\"${name}\\":`)] as const);
  expect(found.every(([, at]) => at > 0)).toBe(true);
  return { ...i.at, ...Object.fromEntries(found) };
}

/** Writes `text` into the bytes that the signature does not cover. */
function smuggle(inputs: Inputs, text: string): number {
  const at = Math.ceil((64 * inputs.blocks - inputs.dot - 1) / 4);
  const start = inputs.dot + 1 + 4 * at;
  const encoded = Buffer.from(b64(text));
  // Within what the circuit decodes, or the attack would fail for that alone.
  expect(4 * at + encoded.length).toBeLessThanOrEqual(560);
  encoded.forEach((c, i) => (inputs.signed[start + i] = c));
  return 3 * at;
}

describe('accepts', () => {
  it('the published government sample', async () => {
    const root = new URL('../../../fixtures/', import.meta.url);
    const { published } = JSON.parse(readFileSync(new URL('proofs.json', root), 'utf8'));
    const token = readFileSync(new URL('in/nic_published_sample.jwt', root), 'utf8');
    const pem = readFileSync(new URL('in/keys/nic_irp1_4DE1544A.pem', root), 'utf8').replace(/-----[^-]+-----|\s/g, '');
    const nic = new Uint8Array(Buffer.from(pem, 'base64').subarray(-261, -5));
    const { shown, inputs } = circuitInputs(token, {
      modulus: nic,
      sellerSalt: new Uint8Array(32).fill(7),
      buyerSalt: new Uint8Array(32).fill(9),
    });
    for (const [name, value] of Object.entries(shown)) expect(toHex(value)).toBe(published[name]);
    expect(await solves(inputs)).toBe(true);
  });

  it.each([
    ['payloads of every length modulo three', { DocNo: 'INV/12' }],
    ['', { DocNo: 'INV/123' }],
    ['a buyer without a tax number', { BuyerGstin: 'URP' }],
    ['an amount with paise', { TotInvVal: 123456789.05 }],
  ])('%s %o', async (_, fields) => expect(await solves(honest(sign(fields)))).toBe(true));

  it('an amount at the end of the document', async () => {
    const { TotInvVal, ...rest } = invoice;
    const text = JSON.stringify({ ...rest, TotInvVal });
    const body = `${b64('{"alg":"RS256","kid":"K"}')}.${b64(JSON.stringify({ iss: 'TEST', data: text }))}`;
    const token = `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey).toString('base64url')}`;
    expect(await solves(honest(token))).toBe(true);
  });

  it('the longest text that fits, and says so when it does not', async () => {
    const lengths = Array.from({ length: 200 }, (_, n) => {
      try {
        honest(sign({ DocNo: 'N'.repeat(n + 1) }, 'K'.repeat(90)));
        return n + 1;
      } catch (e) {
        expect(e).toBeInstanceOf(DocumentError);
        return 0;
      }
    });
    const longest = Math.max(...lengths);
    const token = sign({ DocNo: 'N'.repeat(longest) }, 'K'.repeat(90));
    expect(token.lastIndexOf('.')).toBeGreaterThan(688);
    expect(await solves(honest(token))).toBe(true);
  });
});

describe('refuses', () => {
  it('a signature, key or text that was changed', async () => {
    const good = honest();
    expect(await solves(good)).toBe(true);
    const flip = (list: number[], i: number) => list.map((b, j) => (j === i ? b ^ 1 : b));
    expect(await solves({ ...good, signature: flip(good.signature, 200) })).toBe(false);
    expect(await solves({ ...good, signed: flip(good.signed, good.dot + 40) })).toBe(false);
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'jwk' }).n!;
    const wrong = { ...secrets, modulus: new Uint8Array(Buffer.from(other, 'base64url')) };
    expect(await solves(circuitInputs(sign(), wrong).inputs)).toBe(false);
  });

  it('the second form of a signature, larger than the modulus', async () => {
    const n = BigInt(`0x${toHex(modulus)}`);
    for (let i = 0; ; i++) {
      const good = honest(sign({ DocNo: `INV/${i}` }));
      const larger = BigInt(`0x${Buffer.from(good.signature).toString('hex')}`) + n;
      if (larger >> 2048n) continue;
      const signature = [...Buffer.from(larger.toString(16).padStart(512, '0'), 'hex')];
      expect(await solves({ ...good, signature })).toBe(false);
      return;
    }
  });

  it('any other shown value', async () => {
    const good = honest();
    const ref = (salt: Uint8Array, id: string) => halves(identifierHash(salt, id));
    const changes: Record<string, string | string[]>[] = [
      { key: halves(sha256(utf8(`IN:${'cd'.repeat(32)}`))) },
      { seller_ref: ref(secrets.sellerSalt, BUYER) },
      { seller_ref: ref(secrets.buyerSalt, SELLER) },
      { buyer_ref: ref(secrets.buyerSalt, SELLER) },
      { total: hex('5001') },
      { total: hex('5000.0') },
      { total: hex('500') },
      { total: hex('\x005000') },
      { issued: hex('2026-12-09 10:00:00') },
    ];
    // A leading zero byte is the same number, which is why the contract
    // refuses zero bytes itself.
    expect(await Promise.all(changes.map((c) => solves({ ...good, ...c })))).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
    ]);
  });

  it('a credit note', async () => {
    const note = sign({ DocTyp: 'CRN' });
    expect(() => honest(note)).toThrow(DocumentError);
    expect(await solves(disguised(note, sign()))).toBe(false);
  });

  // The bytes after the signed text are the prover's own. Everything below is
  // written there in full, so only its place can give it away.
  it.each([
    ['kind', '\\"DocTyp\\":\\"INV\\"', () => ({}), { DocTyp: 'CRN' }],
    ['total', '\\"TotInvVal\\":9999999,', () => ({ total: hex('9999999') }), {}],
    [
      'seller',
      `\\"SellerGstin\\":\\"${BUYER}\\"`,
      () => ({ seller_ref: halves(identifierHash(secrets.sellerSalt, BUYER)) }),
      {},
    ],
    [
      'buyer',
      `\\"BuyerGstin\\":\\"${SELLER}\\"`,
      () => ({ buyer_ref: halves(identifierHash(secrets.buyerSalt, SELLER)) }),
      {},
    ],
    ['irn', `\\"Irn\\":\\"${'cd'.repeat(32)}\\"`, () => ({ key: halves(sha256(utf8(`IN:${'cd'.repeat(32)}`))) }), {}],
    ['issued', '\\"IrnDt\\":\\"2026-01-01 10:00:00\\"', () => ({ issued: hex('2026-01-01 10:00:00') }), {}],
  ])('a field written after the signed text: %s', async (name, text, shown, fields) => {
    const short = { DocDt: undefined, ItemCnt: undefined, MainHsnCode: undefined };
    const inputs = { ...disguised(sign({ ...short, ...fields }), sign(short)), ...shown() };
    const at = smuggle(inputs, text);
    inputs.at = { ...inputs.at, [name]: at, ...(name === 'total' ? { total_len: 7 } : {}) };
    expect(await solves(inputs)).toBe(false);
  });

  it('a field that a document number imitates', async () => {
    // A seller chooses the number. The portal escapes the quotes in it.
    const number = 'X","TotInvVal":9999999,"DocTyp":"INV","Y":"';
    const token = sign({ DocNo: number });
    const inputs = honest(token);
    expect(await solves(inputs)).toBe(true);
    const text = payload(inputs);
    const at = text.indexOf('TotInvVal');
    expect(text.slice(at - 4, at)).toBe('\\\\\\"');
    for (const start of [at - 4, at - 3, at - 2, at - 1]) {
      const forged = { ...inputs, total: hex('9999999'), at: { ...inputs.at, total: start, total_len: 7 } };
      expect(await solves(forged)).toBe(false);
    }
    for (const name of ['DocTyp', 'DocTyp\\', '\\"DocTyp\\":\\"INV\\']) {
      const note = disguised(sign({ DocTyp: 'CRN', DocNo: name }), sign());
      const body = payload(note);
      for (let i = body.indexOf('DocTyp'); i >= 0; i = body.indexOf('DocTyp', i + 1)) {
        for (const back of [1, 2, 3, 4]) {
          expect(await solves({ ...note, at: { ...note.at, kind: i - back } })).toBe(false);
        }
      }
    }
  });

  it('a value cut short or run on', async () => {
    const inputs = honest(sign({ TotInvVal: 5000.25 }));
    const cut = (total: string) =>
      solves({ ...inputs, total: hex(total), at: { ...inputs.at, total_len: total.length } });
    expect(await cut('5000.25')).toBe(true);
    for (const total of ['5', '5000', '5000.', '5000.2', '5000.25,']) expect(await cut(total)).toBe(false);

    const buyer = { ...inputs, buyer_ref: halves(identifierHash(secrets.buyerSalt, BUYER.slice(0, 14))) };
    expect(await solves({ ...buyer, at: { ...inputs.at, buyer_len: 14 } })).toBe(false);

    // On to the next comma, past the end of the amount.
    const whole = honest();
    const past = '5000,\\"ItemCnt\\":1';
    expect(payload(whole)).toContain(`${past},`);
    expect(await solves({ ...whole, total: hex(past), at: { ...whole.at, total_len: past.length } })).toBe(false);

    // More digits than are packed: the last one would be lost.
    const digits = '1'.repeat(21);
    const many = disguised(
      sign({}, 'K', (d) => d.replace('5000', digits)),
      sign(),
    );
    const lost = { ...many, total: hex(digits.slice(1)), at: positions(many) };
    expect(await solves({ ...lost, at: { ...lost.at, total_len: 21 } })).toBe(false);
    expect(await solves({ ...lost, at: { ...lost.at, total_len: 20 } })).toBe(false);

    const longer = [{ SellerGstin: `${SELLER}X` }, { Irn: `${IRN}a` }, { IrnDt: '2026-12-10 10:00:00Z' }];
    for (const fields of longer) {
      const inputs = disguised(sign(fields), sign());
      expect(await solves({ ...inputs, at: positions(inputs) })).toBe(false);
    }
  });

  it('a value that is not what its name says', async () => {
    const irn = 'AB'.repeat(32);
    const upper = disguised(sign({ Irn: irn }), sign());
    expect(await solves({ ...upper, key: halves(sha256(utf8(`IN:${irn}`))) })).toBe(false);

    // An empty buyer, one with 16 characters, and one that ends early.
    const buyers: [string, Uint8Array, number][] = [
      ['', new Uint8Array(), 0],
      [`${BUYER}X`, utf8(`${BUYER}\0`), 16],
      ['AB"C', utf8('AB\\\\'), 4],
    ];
    for (const [BuyerGstin, hashed, length] of buyers) {
      const inputs = disguised(sign({ BuyerGstin }), sign());
      const buyer_ref = halves(sha256(secrets.buyerSalt, hashed));
      expect(await solves({ ...inputs, buyer_ref, at: { ...positions(inputs), buyer_len: length } })).toBe(false);
    }
  });

  it('an amount that is not a plain number', async () => {
    for (const TotInvVal of ['5000', -5000, 1e21, null]) {
      expect(() => honest(sign({ TotInvVal }))).toThrow(DocumentError);
      expect(await solves(disguised(sign({ TotInvVal }), sign()))).toBe(false);
    }
  });

  it('another place for the dot or another number of blocks', async () => {
    const good = honest();
    for (const dot of [good.dot - 1, good.dot + 1, good.dot + 4, 0, 703]) {
      expect(await solves({ ...good, dot })).toBe(false);
    }
    // The same text, read from one group of characters earlier or later.
    for (const groups of [-1, 1]) {
      const at = Object.fromEntries(
        Object.entries(good.at).map(([k, v]) => [k, k.endsWith('_len') ? v : v - 3 * groups]),
      );
      expect(await solves({ ...good, dot: good.dot + 4 * groups, at })).toBe(false);
    }
    // A whole payload of the prover's own after a second dot.
    const forged = { ...good, signed: [...good.signed] };
    const start = 64 * good.blocks;
    forged.signed[start] = '.'.charCodeAt(0);
    Buffer.from(b64('\\"DocTyp\\":\\"INV\\"')).forEach((c, i) => (forged.signed[start + 1 + i] = c));
    expect(await solves({ ...forged, dot: start, at: { ...good.at, kind: 0 } })).toBe(false);
    for (const blocks of [0, good.blocks - 1, good.blocks + 1, 11, 12]) {
      expect(await solves({ ...good, blocks })).toBe(blocks === good.blocks);
    }
  });
});

it('proofs in the fixtures belong to their QR code', () => {
  const f = JSON.parse(readFileSync(new URL('../../../fixtures/proofs.json', import.meta.url), 'utf8'));
  const { shown } = circuitInputs(f.token, {
    modulus: fromHex(f.modulus),
    sellerSalt: new Uint8Array(32).fill(7),
    buyerSalt: new Uint8Array(32).fill(9),
  });
  for (const [name, value] of Object.entries(shown)) expect(toHex(value)).toBe(f.invoice[name]);
});
