const SEQUENTIAL_GIFT_CODE = /^(GIFT\d+SW)(\d+)$/i;

function parseGiftCode(code) {
  const match = SEQUENTIAL_GIFT_CODE.exec(String(code || '').trim());
  return match ? { prefix: match[1].toUpperCase(), sequence: BigInt(match[2]) } : null;
}

export function isVoucherCodeRangeValid(from, to) {
  if (!from || !to) return true;
  const lower = parseGiftCode(from);
  const upper = parseGiftCode(to);
  if (lower || upper) {
    return !!lower && !!upper && lower.prefix === upper.prefix && lower.sequence <= upper.sequence;
  }
  return String(from).trim().toUpperCase() <= String(to).trim().toUpperCase();
}

export function voucherCodeRangeConditions(from, to) {
  if (!from && !to) return [];

  const lower = from ? parseGiftCode(from) : null;
  const upper = to ? parseGiftCode(to) : null;
  if (lower || upper) {
    const { prefix } = lower || upper;
    const conditions = [{ code: { $regex: `^${prefix}\\d+$`, $options: 'i' } }];
    const sequence = {
      $convert: {
        input: {
          $substrCP: [
            '$code',
            prefix.length,
            { $subtract: [{ $strLenCP: '$code' }, prefix.length] },
          ],
        },
        to: 'long',
        onError: null,
        onNull: null,
      },
    };
    if (lower) conditions.push({ $expr: { $gte: [sequence, Number(lower.sequence)] } });
    if (upper) conditions.push({ $expr: { $lte: [sequence, Number(upper.sequence)] } });
    return conditions;
  }

  const code = {};
  if (from) code.$gte = String(from).trim().toUpperCase();
  if (to) code.$lte = String(to).trim().toUpperCase();
  return [{ code }];
}

export function applyVoucherCodeRange(filter, from, to) {
  const conditions = voucherCodeRangeConditions(from, to);
  if (!conditions.length) return filter;
  filter.$and = [...(filter.$and || []), ...conditions];
  return filter;
}
