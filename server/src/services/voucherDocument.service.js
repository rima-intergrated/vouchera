import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { barcodePng } from '../utils/barcode.js';
import { fileURLToPath } from 'node:url';

// Standalone voucher document (PDF): brand, value, code, barcode, QR, expiry, terms.
// Barcode/QR encode the voucher code ONLY — never value or customer data.
export function money(n) {
  return `K${Number(n).toLocaleString('en-MW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// PNG IHDR stores width/height as big-endian uint32 at offsets 16/20 —
// needed to scale the barcode without distorting it (barcodes must keep
// their aspect ratio to stay scannable).
function pngSize(buf) {
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

const giftCardTemplatePath = fileURLToPath(new URL('../assets/giftcard-template.jpg', import.meta.url));

async function buildGiftCardPdf(voucher, barcodeBuf) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const templateWidth = 1011;
    const templateHeight = 583;
    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;
    const scale = Math.min(pageWidth / templateWidth, pageHeight / templateHeight);
    const renderedWidth = templateWidth * scale;
    const renderedHeight = templateHeight * scale;
    const templateX = (pageWidth - renderedWidth) / 2;
    const templateY = (pageHeight - renderedHeight) / 2;

    doc.image(giftCardTemplatePath, templateX, templateY, {
      width: renderedWidth,
      height: renderedHeight,
    });

    // Blank white inset in the supplied template: approximately
    // x=451..971 and y=135..293 in the original 1011x583 image.
    const inset = {
      x: templateX + 451 * scale,
      y: templateY + 135 * scale,
      width: 520 * scale,
      height: 158 * scale,
    };

    const barcodeMaxWidth = Math.min(inset.width - 24 * scale, 400 * scale);
    const bc = pngSize(barcodeBuf);
    const barcodeWidth = barcodeMaxWidth;
    const barcodeHeight = barcodeWidth * (bc.h / bc.w);
    const barcodeX = inset.x + (inset.width - barcodeWidth) / 2;
    const barcodeY = inset.y + Math.max(10 * scale, (inset.height - barcodeHeight - 26 * scale) / 2);

    doc.image(barcodeBuf, barcodeX, barcodeY, {
      width: barcodeWidth,
      height: barcodeHeight,
    });

    doc.fillColor('#1A2332').font('Helvetica-Bold').fontSize(11 * scale)
      .text(voucher.code, inset.x, barcodeY + barcodeHeight + 8 * scale, {
        width: inset.width,
        align: 'center',
        lineBreak: false,
      });

    doc.end();
  });
}

export async function buildVoucherPdf(voucher) {
  const [qrPng, barcodeBuf] = await Promise.all([
    QRCode.toBuffer(voucher.code, { width: 360, margin: 1 }),
    barcodePng(voucher.code),
  ]);

  if (voucher.type === 'GIFT_CARD') {
    return buildGiftCardPdf(voucher, barcodeBuf);
  }

  const stores = (voucher.validStores ?? []).map((s) => s.name).filter(Boolean);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 60 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 120;
    let y = 90;

    doc.fillColor('#0B2545').fontSize(34).font('Helvetica-Bold')
      .text('SHOPWISE', 60, y, { width: pageWidth, align: 'center' });
    y += 44;
    doc.fillColor('#5B6B82').fontSize(13).font('Helvetica')
      .text('S H O P P I N G   V O U C H E R', 60, y, { width: pageWidth, align: 'center' });
    y += 40;

    doc.fillColor('#2D6A4F').fontSize(46).font('Helvetica-Bold')
      .text(money(voucher.originalValue), 60, y, { width: pageWidth, align: 'center' });
    y += 60;

    doc.fillColor('#1A2332').fontSize(22).font('Helvetica-Bold')
      .text(voucher.code, 60, y, { width: pageWidth, align: 'center' });
    y += 36;

    // Barcode (CODE128) — width-only scaling preserves the aspect ratio.
    const bcWidth = 260;
    const bc = pngSize(barcodeBuf);
    const bcHeight = Math.round(bcWidth * (bc.h / bc.w));
    doc.image(barcodeBuf, (doc.page.width - bcWidth) / 2, y, { width: bcWidth, height: bcHeight });
    y += bcHeight + 24;

    const qrSize = 150;
    doc.image(qrPng, (doc.page.width - qrSize) / 2, y, { width: qrSize, height: qrSize });
    y += qrSize + 20;

    doc.fillColor('#1A2332').fontSize(13).font('Helvetica-Bold')
      .text(
        `Valid until ${new Date(voucher.expiryDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`,
        60, y, { width: pageWidth, align: 'center' }
      );
    y += 30;

    doc.fillColor('#1A2332').fontSize(12).font('Helvetica-Bold').text('Terms and Conditions', 60, y);
    y += 18;
    doc.fillColor('#5B6B82').fontSize(10).font('Helvetica');
    const terms = [
      `Valid at participating Shopwise stores${stores.length ? ` (${stores.join(', ')})` : ''}.`,
      'Redeemable in store only; present this voucher at the till.',
      'Partial redemptions allowed; the remaining balance stays on this voucher.',
      'Not redeemable for cash. Not replaceable if lost or stolen.',
      'Void after the expiry date. Shopwise reserves the right to refuse fraudulent vouchers.',
    ];
    for (const term of terms) {
      doc.text(`•  ${term}`, 70, y, { width: pageWidth - 20 });
      y = doc.y + 4;
    }

    doc.fillColor('#5B6B82').fontSize(9)
      .text(`Voucher ${voucher.code} • shopwise.mw`, 60, doc.page.height - 80, { width: pageWidth, align: 'center' });

    doc.end();
  });
}
