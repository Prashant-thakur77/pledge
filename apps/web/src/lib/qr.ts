// Reads the QR codes in a picture or a camera frame. The signed code
// of an e-invoice has more than a hundred squares on each side, so the reader
// has to cope with small squares, a tilted hand and a shadow.
import { fromBase64Url } from '@pledge/sdk';

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type Reader = (source: CanvasImageSource, width: number, height: number) => Promise<string[]>;

/** Larger pictures are made smaller first: phones refuse a canvas of the size their own camera takes. */
const LONGEST = 3_000;

/** Some browsers read QR codes themselves. */
const native = (): Detector | undefined => {
  const Native = (globalThis as { BarcodeDetector?: new (o: object) => Detector }).BarcodeDetector;
  try {
    return Native && new Native({ formats: ['qr_code'] });
  } catch {
    return undefined;
  }
};

let zxing: Promise<Reader> | undefined;
/** The reader for all other browsers, loaded from this site when it is first needed. */
function ours(): Promise<Reader> {
  zxing ??= (async () => {
    const { prepareZXingModule, readBarcodes } = await import('zxing-wasm/reader');
    const file = new URL('zxing-wasm/reader/zxing_reader.wasm', import.meta.url).href;
    await prepareZXingModule({ overrides: { locateFile: () => file }, fireImmediately: true });
    const canvas = document.createElement('canvas');
    return async (source: CanvasImageSource, width: number, height: number) => {
      const scale = Math.min(1, LONGEST / Math.max(width, height));
      [canvas.width, canvas.height] = [Math.round(width * scale), Math.round(height * scale)];
      const draw = canvas.getContext('2d', { willReadFrequently: true })!;
      draw.drawImage(source, 0, 0, canvas.width, canvas.height);
      const found = await readBarcodes(draw.getImageData(0, 0, canvas.width, canvas.height), { formats: ['QRCode'] });
      return found.map((f) => f.text).filter(Boolean);
    };
  })();
  // A download that failed can be tried again.
  zxing.catch(() => {
    zxing = undefined;
  });
  return zxing;
}

/** The signed code of an e-invoice is three long parts with dots between them. */
const SIGNED = /eyJ[\w-]{10,}\.[\w-]{40,}\.[\w-]{300,}/g;
export function signedIn(text: string): string[] {
  // An e-mail often breaks a long code into lines. A signature of the tax portals has 342 characters, so what follows it is left out.
  const joined = () => text.replace(/\s+/g, '').match(/eyJ[\w-]{10,}\.[\w-]{40,}\.[\w-]{342}/g);
  return (text.match(SIGNED) ?? joined() ?? []).filter((token) => !isWholeInvoice(token));
}

/** A portal's file holds two signed texts: the code, and the whole invoice with the addresses of both parties. The check needs the code. */
function isWholeInvoice(token: string): boolean {
  try {
    return new TextDecoder().decode(fromBase64Url(token.split('.')[1]!)).includes('SellerDtls');
  } catch {
    return false;
  }
}

/** The reader could not be fetched. The picture may be fine. */
export class NoReader extends Error {
  override message = 'The reader did not load. Check your connection, or paste the text of the QR code.';
}

/** Every code in the picture. */
export const readQrs: Reader = async (source, width, height) => {
  const found = (
    (await native()
      ?.detect(source)
      .catch(() => [])) ?? []
  )
    .map((f) => f.rawValue)
    .filter(Boolean);
  if (found.some((t) => signedIn(t).length)) return found;
  const read = await ours().catch(() => {
    throw new NoReader();
  });
  return [...found, ...(await read(source, width, height))];
};

/** The one that the government signed, or else the first. Many invoices also carry a code for paying them. */
export async function readQr(source: CanvasImageSource, width: number, height: number): Promise<string | undefined> {
  const found = await readQrs(source, width, height);
  return found.find((t) => signedIn(t).length) ?? found[0];
}
