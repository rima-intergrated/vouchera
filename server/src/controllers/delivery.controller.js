import { ZipArchive } from 'archiver';
import Voucher from '../models/Voucher.js';
import NotificationDelivery from '../models/NotificationDelivery.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { audit, escapeRegExp } from '../utils/helpers.js';
import { buildVoucherPdf } from '../services/voucherDocument.service.js';
import { dispatchNotification, availableChannels } from '../services/notification.service.js';
import { applyVoucherCodeRange } from '../utils/voucherCodeRange.js';

// GET /api/vouchers/notify-channels — which delivery channels exist and
// whether a provider is configured (literal path; mounted before '/:id').
export const listNotifyChannels = asyncHandler(async (req, res) => {
  res.json({ channels: availableChannels() });
});

// GET /api/vouchers/:id/pdf — downloadable voucher document.
export const downloadVoucherPdf = asyncHandler(async (req, res) => {
  const voucher = await Voucher.findById(req.params.id).populate('validStores', 'name code');
  if (!voucher) throw ApiError.notFound('Voucher not found');
  const pdf = await buildVoucherPdf(voucher);
  audit({ actor: req.user, action: 'voucher.download', entity: 'Voucher', entityId: String(voucher._id), metadata: { code: voucher.code }, req });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="shopwise-voucher-${voucher.code}.pdf"`);
  res.send(pdf);
});

const MAX_VOUCHER_PDF_EXPORT = 200;

// GET /api/vouchers/export-pdfs.zip — PDFs matching the voucher-list filters.
export const downloadVoucherPdfZip = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.q) {
    filter.code = { $regex: `^${escapeRegExp(String(req.query.q).trim().toUpperCase())}`, $options: 'i' };
  }
  applyVoucherCodeRange(filter, req.query.codeFrom, req.query.codeTo);
  if (req.query.status) filter.status = req.query.status;
  if (req.query.store) filter.validStores = req.query.store;
  if (req.query.campaign) filter.campaign = req.query.campaign;
  if (req.query.from || req.query.to) {
    filter.createdAt = {};
    if (req.query.from) filter.createdAt.$gte = new Date(`${req.query.from}T00:00:00.000Z`);
    if (req.query.to) filter.createdAt.$lte = new Date(`${req.query.to}T23:59:59.999Z`);
  }

  const vouchers = await Voucher.find(filter)
    .populate('validStores', 'name code')
    .sort({ createdAt: 1, _id: 1 })
    .limit(MAX_VOUCHER_PDF_EXPORT + 1);

  if (!vouchers.length) throw ApiError.notFound('No vouchers match the selected filters');
  if (vouchers.length > MAX_VOUCHER_PDF_EXPORT) {
    throw ApiError.badRequest(`The selected range matches more than ${MAX_VOUCHER_PDF_EXPORT} vouchers. Narrow the date range or filters and try again.`);
  }

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="shopwise-vouchers.zip"');
  const archive = new ZipArchive({ zlib: { level: 1 } });
  archive.on('error', (err) => res.destroy(err));
  archive.pipe(res);

  const CONCURRENT = 5;
  let currentIndex = 0;
  const total = vouchers.length;

  async function worker() {
    while (currentIndex < total) {
      const i = currentIndex++;
      try {
        const voucher = vouchers[i];
        const pdf = await buildVoucherPdf(voucher);
        archive.append(pdf, { name: `shopwise-voucher-${voucher.code}.pdf` });
      } catch (err) {
        console.error(`Failed to generate PDF for voucher index ${i}`, err);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENT }, () => worker()));
  await archive.finalize();

  audit({
    actor: req.user,
    action: 'voucher.bulk_download',
    entity: 'Voucher',
    metadata: { count: vouchers.length, from: req.query.from || null, to: req.query.to || null },
    req,
  });
});

// POST /api/vouchers/:id/notify — queue a delivery via a configured provider.
// Providers are plugged into notification.service; with none configured the
// attempt is logged as failed and a 501 is returned (never silently dropped).
export const notifyVoucher = asyncHandler(async (req, res) => {
  const voucher = await Voucher.findById(req.params.id).select('code originalValue expiryDate status');
  if (!voucher) throw ApiError.notFound('Voucher not found');
  if (['CANCELLED', 'EXPIRED'].includes(voucher.status)) {
    throw ApiError.badRequest(`Cannot send a ${voucher.status} voucher`);
  }
  const delivery = await dispatchNotification({
    voucher,
    channel: req.body.channel,
    recipient: req.body.recipient,
    actor: req.user,
  });
  audit({
    actor: req.user,
    action: 'voucher.notify',
    entity: 'NotificationDelivery',
    entityId: String(delivery._id),
    metadata: { code: voucher.code, channel: delivery.channel, recipient: delivery.recipient },
    req,
  });
  res.status(201).json({
    delivery: {
      id: String(delivery._id),
      channel: delivery.channel,
      recipient: delivery.recipient,
      status: delivery.status,
    },
  });
});

// GET /api/vouchers/:id/deliveries — attempt history for the voucher.
export const voucherDeliveries = asyncHandler(async (req, res) => {
  const voucher = await Voucher.findById(req.params.id).select('_id');
  if (!voucher) throw ApiError.notFound('Voucher not found');
  const items = await NotificationDelivery.find({ voucher: voucher._id }).sort({ createdAt: -1 }).limit(50).lean();
  res.json({
    items: items.map((d) => ({
      id: String(d._id),
      channel: d.channel,
      recipient: d.recipient,
      status: d.status,
      error: d.error || null,
      createdAt: d.createdAt,
    })),
  });
});
