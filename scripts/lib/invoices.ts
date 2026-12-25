// Makes synthetic invoices signed with a TEST key. None of this is government data.
import { createHash, createSign, randomInt } from 'node:crypto';

export const TEST_KID = 'TEST-PLEDGE-1';

export interface TestInvoice {
  sellerGstin: string;
  buyerGstin: string;
  number: string;
  /** In rupees. */
  total: number;
  issued: Date;
}

const b64 = (text: string) => Buffer.from(text).toString('base64url');

/** Indian wall-clock time, as `IrnDt` writes it. */
const indianTime = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');

/** A random identifier in the shape of a GSTIN. State code 00 is never issued. */
export function testGstin(): string {
  const letters = Array.from({ length: 5 }, () => String.fromCharCode(65 + randomInt(26))).join('');
  return `00${letters}${String(randomInt(10_000)).padStart(4, '0')}T1ZT`;
}

/** The text of a signed e-invoice QR code, in the government's format. */
export function testQr(invoice: TestInvoice, privateKeyPem: string): string {
  const { sellerGstin, buyerGstin, number, total, issued } = invoice;
  const irnDate = indianTime(issued);
  const [year, month, day] = irnDate.slice(0, 10).split('-') as [string, string, string];
  const first = Number(month) >= 4 ? Number(year) : Number(year) - 1;
  const financialYear = `${first}-${String(first + 1).slice(2)}`;
  const irn = createHash('sha256').update(`${sellerGstin}${financialYear}INV${number.toUpperCase()}`).digest('hex');
  const data = JSON.stringify({
    SellerGstin: sellerGstin,
    BuyerGstin: buyerGstin,
    DocNo: number,
    DocTyp: 'INV',
    DocDt: `${day}/${month}/${year}`,
    TotInvVal: total,
    ItemCnt: 1,
    MainHsnCode: '9983',
    Irn: irn,
    IrnDt: irnDate,
  });
  const signed = `${b64(JSON.stringify({ alg: 'RS256', kid: TEST_KID, typ: 'JWT' }))}.${b64(JSON.stringify({ iss: 'TEST', data }))}`;
  return `${signed}.${createSign('RSA-SHA256').update(signed).sign(privateKeyPem).toString('base64url')}`;
}
