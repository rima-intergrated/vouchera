import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import Voucher from '../models/Voucher.js';
import VoucherRedemption from '../models/VoucherRedemption.js';
import User from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { escapeRegExp } from '../utils/helpers.js';
import { sendCsv } from '../utils/csv.js';

// Accepts a user id or email; unknown emails match nothing (empty result, not an error).
async function cashierMatch(value) {
  if (mongoose.isValidObjectId(value)) return new mongoose.Types.ObjectId(value);
  const user = await User.findOne({ email: String(value).toLowerCase() }).select('_id');
  return user ? user._id : new mongoose.Types.ObjectId();
}

// Shared filter builder for the list and export endpoints: role scoping +
// query filters. Returns the pre-lookup $match and the post-voucher-lookup
// $match (status depends on the joined voucher).
async function buildRedemptionFilters(req) {
  const role = req.user.role;
  const match = {};

  if (role === 'CASHIER') {
    match.cashier = req.user._id;
  } else if (role === 'MANAGER') {
    const storeId = req.user.store?._id || req.user.store || null;
    if (!storeId) throw ApiError.forbidden('No store assigned to this manager account');
    match.store = new mongoose.Types.ObjectId(String(storeId));
    if (req.query.cashier) match.cashier = await cashierMatch(req.query.cashier);
  } else {
    if (req.query.store) match.store = new mongoose.Types.ObjectId(req.query.store);
    if (req.query.cashier) match.cashier = await cashierMatch(req.query.cashier);
  }

  if (req.query.from || req.query.to) {
    match.redeemedAt = {};
    if (req.query.from) match.redeemedAt.$gte = new Date(`${req.query.from}T00:00:00.000Z`);
    if (req.query.to) match.redeemedAt.$lte = new Date(`${req.query.to}T23:59:59.999Z`);
  }
  if (req.query.voucher) {
    // Matches voucher codes AND wallet codes (WALLET rows carry walletCode).
    const rx = { $regex: `^${escapeRegExp(String(req.query.voucher).trim().toUpperCase())}`, $options: 'i' };
    match.$or = [{ voucherCode: rx }, { walletCode: rx }];
  }
  if (req.query.voucherId) match.voucher = new mongoose.Types.ObjectId(req.query.voucherId);
  if (req.query.minAmount || req.query.maxAmount) {
    match.amountRedeemed = {};
    if (req.query.minAmount) match.amountRedeemed.$gte = Number(req.query.minAmount);
    if (req.query.maxAmount) match.amountRedeemed.$lte = Number(req.query.maxAmount);
  }

  const postMatch = {};
  if (req.query.campaign) {
    const vouchers = await Voucher.find({ campaign: req.query.campaign }).select('_id');
    postMatch.voucher = { $in: vouchers.map((v) => v._id) };
  }
  if (req.query.status) postMatch['_voucher.status'] = req.query.status;

  return { match, postMatch };
}

// Joins + reshape shared by list items and export rows.
const DETAIL_STAGES = [
  { $lookup: { from: 'stores', localField: 'store', foreignField: '_id', as: '_store' } },
  { $lookup: { from: 'users', localField: 'cashier', foreignField: '_id', as: '_cashier' } },
  { $lookup: { from: 'customers', localField: 'customer', foreignField: '_id', as: '_customer' } },
  { $lookup: { from: 'users', localField: '_voucher.activatedBy', foreignField: '_id', as: '_activatedBy' } },
  { $lookup: { from: 'users', localField: '_voucher.createdBy', foreignField: '_id', as: '_createdBy' } },
  { $lookup: { from: 'customers', localField: '_voucher.customer', foreignField: '_id', as: '_voucherCustomer' } },
  { $unwind: { path: '$_store', preserveNullAndEmptyArrays: true } },
  { $unwind: { path: '$_cashier', preserveNullAndEmptyArrays: true } },
  { $unwind: { path: '$_customer', preserveNullAndEmptyArrays: true } },
  { $unwind: { path: '$_activatedBy', preserveNullAndEmptyArrays: true } },
  { $unwind: { path: '$_createdBy', preserveNullAndEmptyArrays: true } },
  {
    $project: {
      source: 1,
      redemptionReference: 1,
      voucherCode: 1,
      walletCode: 1,
      amountRedeemed: 1,
      previousBalance: 1,
      newBalance: 1,
      posTransactionReference: 1,
      billTotal: 1,
      tenderMethod: 1,
      tenderAmount: 1,
      tenderReference: 1,
      redeemedAt: 1,
      status: '$_voucher.status',
      store: { name: '$_store.name', code: '$_store.code' },
      cashier: { name: '$_cashier.name', email: '$_cashier.email' },
      customer: {
        name: { $ifNull: ['$_customer.name', '$_voucherCustomer.name'] },
        phone: { $ifNull: ['$_customer.phone', '$_voucherCustomer.phone'] },
      },
      activatedBy: {
        name: { $ifNull: ['$_activatedBy.name', '$_createdBy.name'] },
        email: { $ifNull: ['$_activatedBy.email', '$_createdBy.email'] },
      },
    },
  },
];

// GET /api/redemptions — complete history with role scoping:
//   ADMIN/AUDITOR: all records (optional store/cashier filters)
//   MANAGER:       own store only (store assignment required)
//   CASHIER:       own records only
// Filters: from, to, store, cashier, voucher (code prefix), voucherId,
//          campaign, minAmount, maxAmount, status (current voucher status).
export const listRedemptions = asyncHandler(async (req, res) => {
  const { match, postMatch } = await buildRedemptionFilters(req);

  const pipeline = [
    { $match: match },
    {
      $lookup: {
        from: 'vouchers',
        localField: 'voucher',
        foreignField: '_id',
        as: '_voucher',
      },
    },
    { $unwind: { path: '$_voucher', preserveNullAndEmptyArrays: true } },
  ];
  if (Object.keys(postMatch).length) pipeline.push({ $match: postMatch });

  const page = Math.max(1, parseInt(req.query.page ?? '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit ?? '20', 10) || 20));

  pipeline.push(
    { $sort: { redeemedAt: -1 } },
    {
      $facet: {
        items: [
          { $skip: (page - 1) * limit },
          { $limit: limit },
          ...DETAIL_STAGES,
        ],
        total: [{ $count: 'count' }],
      },
    }
  );

  const [result] = await VoucherRedemption.aggregate(pipeline);
  const items = (result?.items ?? []).map((r) => ({ ...r, id: String(r._id), status: r.status ?? '—' }));
  const total = result?.total?.[0]?.count ?? 0;
  res.json({ items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

// ---------------------------------------------------------------------------
// Export — CSV / Excel (xlsx) / PDF of the same filtered, role-scoped set
// that the Redemptions table displays.
// ---------------------------------------------------------------------------

const EXPORT_ROW_LIMIT = 20000;

const EXPORT_COLUMNS = [
  { key: 'redemptionReference', label: 'Reference' },
  { key: 'source', label: 'Source' },
  { key: 'code', label: 'Voucher / Wallet' },
  { key: 'amountRedeemed', label: 'Amount (K)' },
  { key: 'previousBalance', label: 'Previous Balance (K)' },
  { key: 'newBalance', label: 'New Balance (K)' },
  { key: 'storeName', label: 'Store' },
  { key: 'cashierName', label: 'Cashier' },
  { key: 'cashierEmail', label: 'Cashier Email' },
  { key: 'customerName', label: 'Customer Name' },
  { key: 'customerPhone', label: 'Customer Contact' },
  { key: 'activatedByName', label: 'Activated By (Admin)' },
  { key: 'salesReceiptNo', label: 'Sales Receipt No' },
  { key: 'posTransactionReference', label: 'POS Txn' },
  { key: 'billTotal', label: 'Bill Total (K)' },
  { key: 'tenderMethod', label: 'Tender Method' },
  { key: 'tenderAmount', label: 'Tender Amount (K)' },
  { key: 'tenderReference', label: 'Tender Ref' },
  { key: 'redeemedAtText', label: 'Date/Time' },
  { key: 'status', label: 'Status' },
];

function toExportRow(r) {
  return {
    redemptionReference: r.redemptionReference,
    source: r.source ?? 'VOUCHER',
    code: r.voucherCode ?? r.walletCode ?? '',
    amountRedeemed: r.amountRedeemed,
    previousBalance: r.previousBalance,
    newBalance: r.newBalance,
    storeName: r.store?.name ?? '',
    cashierName: r.cashier?.name ?? '',
    cashierEmail: r.cashier?.email ?? '',
    customerName: r.customer?.name ?? '',
    customerPhone: r.customer?.phone ?? '',
    activatedByName: r.activatedBy?.name ?? '',
    salesReceiptNo: r.posTransactionReference,
    posTransactionReference: r.posTransactionReference,
    billTotal: r.billTotal ?? '',
    tenderMethod: r.tenderMethod ?? 'NONE',
    tenderAmount: r.tenderAmount ?? 0,
    tenderReference: r.tenderReference ?? '',
    redeemedAtText: new Date(r.redeemedAt).toLocaleString('en-GB'),
    status: r.status ?? '—',
  };
}

function activeFilters(req) {
  const labels = {
    from: 'From', to: 'To', store: 'Store', cashier: 'Cashier', voucher: 'Voucher',
    campaign: 'Campaign', minAmount: 'Min amount', maxAmount: 'Max amount', status: 'Status',
  };
  const parts = Object.entries(labels)
    .filter(([k]) => req.query[k])
    .map(([k, label]) => `${label}: ${req.query[k]}`);
  return parts.length ? parts.join('  •  ') : 'All redemptions';
}

function exportStamp() {
  return new Date().toISOString().slice(0, 10);
}

async function fetchExportRows(req) {
  const { match, postMatch } = await buildRedemptionFilters(req);
  const pipeline = [
    { $match: match },
    { $lookup: { from: 'vouchers', localField: 'voucher', foreignField: '_id', as: '_voucher' } },
    { $unwind: { path: '$_voucher', preserveNullAndEmptyArrays: true } },
  ];
  if (Object.keys(postMatch).length) pipeline.push({ $match: postMatch });
  pipeline.push({ $sort: { redeemedAt: -1 } }, ...DETAIL_STAGES, { $limit: EXPORT_ROW_LIMIT });
  const rows = await VoucherRedemption.aggregate(pipeline);
  return rows.map(toExportRow);
}

function sendXlsx(res, filename, rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Redemptions');
  ws.columns = EXPORT_COLUMNS.map((c) => ({
    header: c.label,
    key: c.key,
    width: c.key === 'redeemedAtText' ? 20 : ['code', 'posTransactionReference', 'tenderReference'].includes(c.key) ? 18 : 16,
  }));
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B2545' } };
  header.alignment = { vertical: 'middle' };
  for (const row of rows) ws.addRow(row);
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: EXPORT_COLUMNS.length } };

  wb.xlsx.writeBuffer().then((buf) => {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.end(Buffer.from(buf));
  });
}

function sendPdf(res, filename, rows, filterSummary) {
  // Landscape A4 so the table columns fit without truncation.
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 40, bufferPages: true });
  doc.pipe(res);

  const cols = [
    { key: 'redemptionReference', label: 'Reference', w: 70 },
    { key: 'source', label: 'Source', w: 55 },
    { key: 'code', label: 'Voucher/Wallet', w: 105 },
    { key: 'amountRedeemed', label: 'Amount (K)', w: 70, right: true },
    { key: 'storeName', label: 'Store', w: 90 },
    { key: 'cashierName', label: 'Cashier', w: 85 },
    { key: 'customerName', label: 'Customer', w: 85 },
    { key: 'activatedByName', label: 'Activated By', w: 85 },
    { key: 'salesReceiptNo', label: 'Sales Receipt No', w: 85 },
    { key: 'redeemedAtText', label: 'Date/Time', w: 105 },
    { key: 'status', label: 'Status', w: 85 },
  ];
  const left = 40;
  const rowH = 16;
  const tableBottom = 520; // leaves room for the page-number footer
  const cell = (value, x, y, w, { bold = false, right = false, color = '#1A2332' } = {}) => {
    // ~4.5px per char at 8pt Helvetica; truncate so a long store name can
    // never wrap and shift the row grid.
    const max = Math.max(4, Math.floor(w / 4.5));
    let s = String(value ?? '');
    if (s.length > max) s = `${s.slice(0, max - 1)}…`;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor(color)
      .text(s, x, y, { width: w, align: right ? 'right' : 'left', lineBreak: false });
  };
  const drawHeader = (y) => {
    let x = left;
    for (const c of cols) {
      cell(c.label, x, y, c.w, { bold: true, color: '#0B2545', right: c.right });
      x += c.w;
    }
    doc.moveTo(left, y + rowH - 3).lineTo(left + 750, y + rowH - 3)
      .strokeColor('#C9D2E0').lineWidth(0.5).stroke();
    return y + rowH;
  };

  doc.fillColor('#0B2545').fontSize(16).font('Helvetica-Bold')
    .text('Redemptions export', left, 40);
  doc.fontSize(9).font('Helvetica').fillColor('#5B6B82')
    .text(filterSummary, left, 62, { width: 760 })
    .text(`Generated ${new Date().toLocaleString('en-GB')}  •  ${rows.length} record(s)`, left, 76);

  let y = drawHeader(100);
  if (!rows.length) {
    doc.fontSize(10).fillColor('#5B6B82').text('No redemptions match the current filters.', left, y + 10);
  }
  for (const row of rows) {
    if (y + rowH > tableBottom) {
      doc.addPage();
      y = drawHeader(50);
    }
    let x = left;
    for (const c of cols) {
      cell(row[c.key], x, y, c.w, { right: c.right });
      x += c.w;
    }
    y += rowH;
  }

  // Page numbers (buffered pass so every page gets its footer).
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc.font('Helvetica').fontSize(8).fillColor('#5B6B82')
      .text(`Page ${i + 1} of ${range.count}`, left, 538, { width: 750, align: 'center' });
  }
  doc.end();
}

// GET /api/redemptions/export?format=csv|xlsx|pdf — same filters and role
// scoping as the table. Sends the matching file as an attachment.
export const exportRedemptions = asyncHandler(async (req, res) => {
  const format = String(req.query.format || 'csv').toLowerCase();
  const rows = await fetchExportRows(req);
  const stamp = exportStamp();

  if (format === 'csv') {
    sendCsv(res, `redemptions-${stamp}.csv`, EXPORT_COLUMNS, rows);
    return;
  }
  if (format === 'xlsx') {
    sendXlsx(res, `redemptions-${stamp}.xlsx`, rows);
    return;
  }
  if (format === 'pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="redemptions-${stamp}.pdf"`);
    sendPdf(res, `redemptions-${stamp}.pdf`, rows, activeFilters(req));
    return;
  }
  throw ApiError.badRequest('format must be csv, xlsx or pdf');
});

// GET /api/redemptions/:id/receipt — full receipt for one redemption.
// Scoped like history: ADMIN/AUDITOR all, MANAGER own store, CASHIER own
// records, CUSTOMER own customer records. Powers clickable receipts.
export const redemptionReceipt = asyncHandler(async (req, res) => {
  const r = await VoucherRedemption.findById(req.params.id)
    .populate('store', 'name code')
    .populate('cashier', 'name email')
    .populate('customer', 'name phone')
    .populate('voucher', 'code type')
    .lean();
  if (!r) throw ApiError.notFound('Receipt not found');
  const role = req.user.role;
  const me = String(req.user._id);
  if (role === 'CASHIER' && String(r.cashier?._id) !== me) throw ApiError.forbidden('Insufficient permissions');
  if (role === 'CUSTOMER') {
    const own = String(req.user.customer?._id || req.user.customer || '');
    if (!r.customer || String(r.customer._id) !== own) throw ApiError.forbidden('Insufficient permissions');
  }
  if (role === 'MANAGER') {
    const storeId = String(req.user.store?._id || req.user.store || '');
    if (String(r.store?._id) !== storeId) throw ApiError.forbidden('Insufficient permissions');
  }
  res.json({ receipt: serializeReceipt(r) });
});

export function serializeReceipt(r) {
  const stored = r.amountRedeemed ?? 0;
  const lines = [{ label: labelForSource(r), amount: stored }];
  if ((r.tenderAmount ?? 0) > 0) lines.push({ label: `${r.tenderMethod} tender${r.tenderReference ? ` (${r.tenderReference})` : ''}`, amount: r.tenderAmount });
  const total = r.billTotal ?? (stored + (r.tenderAmount ?? 0));
  return {
    kind: 'REDEMPTION',
    id: String(r._id),
    reference: r.redemptionReference,
    source: r.source ?? 'VOUCHER',
    date: r.redeemedAt,
    store: r.store ? { name: r.store.name, code: r.store.code } : null,
    cashier: r.cashier ? { name: r.cashier.name, email: r.cashier.email } : null,
    customer: r.customer ? { name: r.customer.name, phone: r.customer.phone ?? null } : null,
    code: r.voucherCode ?? r.walletCode ?? r.voucher?.code ?? null,
    posTransactionReference: r.posTransactionReference,
    lines,
    total,
    previousBalance: r.previousBalance,
    newBalance: r.newBalance,
    pointsUsed: r.metadata?.pointsUsed ?? null,
    pointsDiscount: r.metadata?.pointsDiscount ?? null,
  };
}

function labelForSource(r) {
  if (r.source === 'WALLET') return 'Wallet debit';
  if (r.source === 'LOYALTY') return `Loyalty points (${r.metadata?.pointsUsed ?? ''} pts)`;
  if (r.source === 'GIFT_CARD') return 'Gift card';
  return 'Voucher';
}

// GET /api/redemptions/voucher/:voucherId — per-voucher history for the detail page.
export const voucherRedemptions = asyncHandler(async (req, res) => {
  const voucher = await Voucher.findById(req.params.voucherId).select('code originalValue remainingBalance totalRedeemed status');
  if (!voucher) throw ApiError.notFound('Voucher not found');

  // Managers only see their own store's redemptions of this voucher
  const filter = { voucher: voucher._id };
  if (req.user.role === 'MANAGER') {
    const storeId = req.user.store?._id || req.user.store || null;
    if (!storeId) throw ApiError.forbidden('No store assigned to this manager account');
    filter.store = storeId;
  } else if (req.user.role === 'CASHIER') {
    filter.cashier = req.user._id;
  }

  const items = await VoucherRedemption.find(filter)
    .populate('store', 'name code')
    .populate('cashier', 'name email')
    .sort({ redeemedAt: -1 })
    .lean();
  res.json({
    voucher: {
      code: voucher.code,
      originalValue: voucher.originalValue,
      remainingBalance: voucher.remainingBalance,
      totalRedeemed: voucher.totalRedeemed,
      status: voucher.status,
    },
    items: items.map((r) => ({
      id: String(r._id),
      redemptionReference: r.redemptionReference,
      amountRedeemed: r.amountRedeemed,
      previousBalance: r.previousBalance,
      newBalance: r.newBalance,
      store: r.store ? { name: r.store.name, code: r.store.code } : null,
      cashier: r.cashier ? { name: r.cashier.name, email: r.cashier.email } : null,
      posTransactionReference: r.posTransactionReference,
      redeemedAt: r.redeemedAt,
    })),
  });
});
