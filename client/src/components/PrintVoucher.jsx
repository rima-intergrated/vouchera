import { useEffect, useState } from 'react';
import { formatMWK } from '../utils/format.js';
import shopwiseLogo from '../images/shopwise_logo_i.png';

const CODE128_B_PATTERNS = [
  '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213','221312','231212','112232','122132','122231','113222','123122','123221','223211','221132','221231','213212','223112','312131','311222','321122','321221','312212','322112','322211','212123','212321','232121','111323','131123','131321','112313','132113','132311','211313','231113','231311','112133','112331','132131','113123','113321','133121','313121','211331','231131','213113','213311','213131','311123','311321','331121','312113','312311','332111','314111','221411','431111','111224','111422','121124','121421','141122','141221','112214','112412','122114','122411','142112','142211','241211','221114','413111','241112','134111','111242','121142','121241','114212','124112','124211','411212','421112','421211','212141','214121','412121','111143','111341','131141','114113','114311','411113','411311','113141','114131','311141','411131','211412','211214','211232','2331112'
];

function code128B(code) {
  for (const character of code) {
    const value = character.charCodeAt(0);
    if (value < 32 || value > 126) throw new Error(`Unsupported barcode character: ${character}`);
  }

  const values = [104, ...[...code].map((character) => character.charCodeAt(0) - 32), 0];
  let checksum = values[0];
  for (let i = 1; i < values.length - 1; i += 1) checksum += values[i] * i;
  values[values.length - 1] = checksum % 103;

  const widths = values.flatMap((value) => [...CODE128_B_PATTERNS[value]]);
  const modules = widths.map((width) => Number(width));
  let total = modules.reduce((sum, value) => sum + value, 0) + 7;
  let x = 4;
  const bars = [];

  values.forEach((value, symbolIndex) => {
    const pattern = symbolIndex === values.length - 1
      ? CODE128_B_PATTERNS[value] + '2'
      : CODE128_B_PATTERNS[value];
    [...pattern].forEach((width, partIndex) => {
      if (partIndex % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${width}" height="100"/>`);
      x += Number(width);
    });
  });

  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} 100" preserveAspectRatio="none"><g fill="#000">${bars.join('')}</g></svg>`, total };
}

export function generateGiftCardCode(value = 100, serial) {
  const denomination = String(Math.trunc(Number(value))).padStart(3, '0');
  const sequence = String(serial ?? Math.floor(1000 + Math.random() * 9000));
  return `GIFT${denomination}SW${sequence}`;
}

function GiftCardPreview({ voucher, code: initialCode }) {
  const [code, setCode] = useState(initialCode);

  useEffect(() => {
    setCode(initialCode);
  }, [initialCode]);

  useEffect(() => {
    const urlCode = new URLSearchParams(window.location.search).get('code');
    if (urlCode) setCode(urlCode);

    window.setGiftCardCode = (nextCode) => {
      if (typeof nextCode !== 'string' || !nextCode.trim()) throw new Error('Gift card code must be a non-empty string');
      setCode(nextCode.trim());
    };

    window.generateGiftCardCode = generateGiftCardCode;
    return () => {
      delete window.setGiftCardCode;
      delete window.generateGiftCardCode;
    };
  }, []);

  let barcode;
  try {
    barcode = code128B(code).svg;
  } catch (error) {
    barcode = '';
  }

  const terms = 'This gift card is redeemable at any Shopwise store. This card is valid for three (3) months from the date of purchase. This card is redeemable once only, in a single transaction. The card is to be returned at the point of redemption. Any unused balance will be forfeited upon redemption or expiry. Should the purchase value exceed the card value, the difference must be settled by the customer. This card cannot be exchanged for cash, refunded or reloaded. This card must be activated at the time of purchase to be valid and returned to management after redemption. The safekeeping of this gift card is the sole responsibility of the cardholder. Shopwise shall not be held liable for any loss, theft, damage or unauthorised use resulting from the cardholder\'s negligence.';

  return (
    <div className="gift-card-sheet">
      <div className="gift-card" data-code={code}>
        <div className="gift-card-logo"><img src={shopwiseLogo} alt="Shopwise" /></div>
        <section className="gift-card-terms">
          <h2>TERMS &amp; CONDITIONS</h2>
          <p>{terms}</p>
        </section>
        <section className="gift-card-barcode-panel">
          {barcode && <div className="gift-card-barcode" dangerouslySetInnerHTML={{ __html: barcode }} />}
          <div className="gift-card-code">{code}</div>
        </section>
        <div className="gift-card-code-bottom">{code}</div>
        <div className="gift-card-stripe" />
      </div>
    </div>
  );
}

export default function PrintVoucher({ voucher, qrCode, barcode }) {
  const isGiftCardVoucher = voucher.type === 'GIFT_CARD' || /^GIFT\d+SW/i.test(voucher.code);
  if (isGiftCardVoucher) return <GiftCardPreview voucher={voucher} code={voucher.code} />;

  return (
    <div className="print-sheet">
      <div className="print-voucher">
        <div className="print-brand">SHOPWISE</div>
        <div className="print-title">SHOPPING VOUCHER</div>
        <div className="print-value">{formatMWK(voucher.originalValue)}</div>
        <div className="print-code">{voucher.code}</div>
        {barcode ? <img className="print-barcode" src={barcode} alt={`Barcode for voucher ${voucher.code}`} /> : qrCode && <img className="print-qr" src={qrCode} alt={`QR code for voucher ${voucher.code}`} />}
        <div className="print-expiry">Valid until {new Date(voucher.expiryDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</div>
        <div className="print-terms">
          <strong>Terms and Conditions</strong>
          <ul>
            <li>Valid at participating Shopwise stores{voucher.validStores?.length ? ` (${voucher.validStores.map((s) => s.name).join(', ')})` : ''}.</li>
            <li>Redeemable in store only; present this voucher at the till.</li>
            <li>Partial redemptions allowed; the remaining balance stays on this voucher.</li>
            <li>Not redeemable for cash. Not replaceable if lost or stolen.</li>
            <li>Void after the expiry date. Shopwise reserves the right to refuse fraudulent vouchers.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
