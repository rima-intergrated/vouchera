import bwipjs from 'bwip-js';

// CODE128 payload is the voucher code ONLY — same rule as the QR payload:
// never value or customer data. Returns a PNG data URL so callers can use
// it exactly like the existing QR data URLs.
export async function barcodeDataUrl(code) {
  const png = await bwipjs.toBuffer({
    bcid: 'code128',
    text: String(code),
    scale: 3,
    height: 12,
    includetext: true,
    textxalign: 'center',
    padding: 2,
  });
  return `data:image/png;base64,${png.toString('base64')}`;
}

// Raw PNG buffer for embedding in PDF documents.
export async function barcodePng(code, { includetext = true } = {}) {
  return bwipjs.toBuffer({
    bcid: 'code128',
    text: String(code),
    scale: 3,
    height: 12,
    includetext,
    textxalign: 'center',
    padding: 2,
  });
}
