// Reads the text of a QR code from a picture or a camera frame. The signed code
// of an e-invoice has more than a hundred squares on each side, so the reader
// has to cope with small squares, a tilted hand and a shadow.

interface Detector { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> }
type Reader = (source: CanvasImageSource, width: number, height: number) => Promise<string | undefined>;

/** Larger pictures are made smaller first: phones refuse a canvas of the size their own camera takes. */
const LONGEST = 3_000;

/** Some browsers read QR codes themselves. */
const native = (): Detector | undefined => {
  const Native = (globalThis as { BarcodeDetector?: new (o: object) => Detector }).BarcodeDetector;
  try { return Native && new Native({ formats: ['qr_code'] }); } catch { return undefined; }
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
      const [found] = await readBarcodes(draw.getImageData(0, 0, canvas.width, canvas.height), { formats: ['QRCode'], maxNumberOfSymbols: 1 });
      return found?.text || undefined;
    };
  })();
  // A download that failed can be tried again.
  zxing.catch(() => { zxing = undefined; });
  return zxing;
}

export const readQr: Reader = async (source, width, height) => {
  const [found] = await native()?.detect(source).catch(() => []) ?? [];
  return found?.rawValue || (await ours())(source, width, height);
};
