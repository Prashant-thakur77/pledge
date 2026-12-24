// Draws a QR code. The writer is loaded from this site when a page needs one.

/** The code for `text` as the address of an SVG picture. */
export async function qrPicture(text: string): Promise<string> {
  const { prepareZXingModule, writeBarcode } = await import('zxing-wasm/writer');
  const file = new URL('zxing-wasm/writer/zxing_writer.wasm', import.meta.url).href;
  await prepareZXingModule({ overrides: { locateFile: () => file }, fireImmediately: true });
  const { svg, error } = await writeBarcode(text, { format: 'QRCode', scale: 4 });
  if (!svg) throw new Error(error || 'The QR code could not be drawn.');
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
