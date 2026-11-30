import VoucherSequence from '../models/VoucherSequence.js';
import { ApiError } from './ApiError.js';

// Barcode voucher scheme for fixed-value vouchers:
//   GIFT{value÷1000}SW{seq}   e.g. GIFT100SW0001 (K100,000),
//                              GIFT200SW0001 (K200,000), …
// The sequence is global per denomination and only ever increases.
// Uniqueness is double-guarded: atomic counter + DB unique index on code.

const BARCODE_TYPES = new Set(['FIXED_VALUE']);
const MAX_SEQ = 99999999; // keeps codes on the GIFT…SW######## scheme

export function isBarcodeVoucherType(type) {
  return BARCODE_TYPES.has(type);
}

// The value segment is value ÷ 1000, so only whole thousands can be
// represented unambiguously (100000 → "100", 200000 → "200").
export function assertBarcodeValue(value) {
  if (!Number.isFinite(value) || value < 1000 || value % 1000 !== 0) {
    throw ApiError.badRequest('Fixed-value vouchers must be a multiple of 1,000 (e.g. 100000, 200000)');
  }
}

function prefixFor(value) {
  return `GIFT${value / 1000}SW`;
}

function formatCode(prefix, seq) {
  return `${prefix}${String(seq).padStart(4, '0')}`;
}

// Atomically reserve `count` sequence numbers for the denomination and
// return them as a contiguous run. Gaps can only appear if the voucher
// insert itself fails afterwards — never between concurrent creators.
async function reserve(value, count) {
  assertBarcodeValue(value);
  const prefix = prefixFor(value);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const doc = await VoucherSequence.findOneAndUpdate(
        { _id: prefix },
        { $inc: { seq: count } },
        { new: true, upsert: true }
      );
      const first = doc.seq - count + 1;
      if (first < 1 || doc.seq > MAX_SEQ) {
        throw ApiError.conflict('Voucher code sequence exhausted for this denomination');
      }
      return { prefix, first };
    } catch (err) {
      // Two first-use creators upserting the same missing key: one loses
      // the race with a duplicate-key error — simply retry.
      if (err?.code === 11000) continue;
      throw err;
    }
  }
  throw ApiError.conflict('Could not allocate voucher codes — please retry');
}

// Next single code, e.g. GIFT100SW0003.
export async function nextBarcodeCode(value) {
  const { prefix, first } = await reserve(value, 1);
  return formatCode(prefix, first);
}

// Contiguous run for bulk (campaign) generation.
export async function nextBarcodeCodes(value, count) {
  const { prefix, first } = await reserve(value, count);
  const codes = [];
  for (let i = 0; i < count; i += 1) codes.push(formatCode(prefix, first + i));
  return codes;
}
