import mongoose from 'mongoose';

// Atomic per-denomination counter backing the barcode voucher scheme.
// _id is the code prefix (e.g. "GIFT100SW"); $inc reserves runs of
// sequence numbers race-free across concurrent creators/instances.
const voucherSequenceSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    seq: { type: Number, required: true, default: 0, min: 0 },
  },
  { collection: 'vouchesequences', versionKey: false }
);

export default mongoose.model('VoucherSequence', voucherSequenceSchema);
