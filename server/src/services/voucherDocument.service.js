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

const shopwiseLogoPath = fileURLToPath(new URL('../assets/shopwise_logo_i.png', import.meta.url));

async function buildGiftCardPdf(voucher, barcodeBuf) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [242.645, 140.031], margin: 0 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pw = doc.page.width;
    const ph = doc.page.height;

    doc.rect(0, 0, pw, ph).fill('#dd0000');

    doc.image(shopwiseLogoPath, 4.9744125, 2.4375, { width: 105.165, height: undefined, fit: [105.165, 23.085], align: 'left', valign: 'top' });

    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(4.1)
      .text('TERMS & CONDITIONS', 8.5, 29.0);

    const terms = 'This gift card is redeemable at any Shopwise store. This card is valid for three (3) months from the date of purchase. This card is redeemable once only, in a single transaction. The card is to be returned at the point of redemption. Any unused balance will be forfeited upon redemption or expiry. Should the purchase value exceed the card value, the difference must be settled by the customer. This card cannot be exchanged for cash, refunded or reloaded. This card must be activated at the time of purchase to be valid and returned to management after redemption. The safekeeping of this gift card is the sole responsibility of the cardholder. Shopwise shall not be held liable for any loss, theft, damage or unauthorised use resulting from the cardholder\'s negligence.';
    doc.fillColor('#FFFFFF').font('Helvetica').fontSize(3.9)
      .text(terms, 8.5, 34.2, { width: 94, height: 70, lineBreak: true, align: 'justify' });

    const panelX = 108;
    const panelY = 31.8;
    const panelW = 124.8;
    const panelH = 37.5;
    doc.roundedRect(panelX, panelY, panelW, panelH, 2.5).fillAndStroke('#FFFFFF', '#D7D7D7');

    const bc = pngSize(barcodeBuf);
    const barcodeW = 115.5;
    const barcodeH = Math.min(20, barcodeW * (bc.h / bc.w));
    doc.image(barcodeBuf, panelX + (panelW - barcodeW) / 2, panelY + 5.2, {
      width: barcodeW,
      height: barcodeH,
    });
    doc.fillColor('#111111').font('Courier-Bold').fontSize(4.5)
      .text(voucher.code, panelX, panelY + 5.2 + barcodeH + 4, {
        width: panelW,
        align: 'center',
        lineBreak: false,
        characterSpacing: 0.7,
      });

    doc.font('Courier-Bold').fontSize(5.2);
    const stripeBottom = 106.8 + 17.9;
    const duplicateCodeY = stripeBottom + (ph - stripeBottom - doc.currentLineHeight()) / 2;
    doc.fillColor('#111111')
      .text(voucher.code, 0, duplicateCodeY, {
        width: pw,
        align: 'center',
        lineBreak: false,
        characterSpacing: 0.9,
      });

    doc.rect(0, 106.8, pw, 17.9).fill('#111111');

    doc.end();
  });
}

export async function buildVoucherPdf(voucher) {
  const [qrPng, barcodeBuf] = await Promise.all([
    QRCode.toBuffer(voucher.code, { width: 360, margin: 1 }),
    barcodePng(voucher.code, { includetext: false }),
  ]);

  if (voucher.type === 'GIFT_CARD' || /^GIFT\d+SW/i.test(voucher.code)) {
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
