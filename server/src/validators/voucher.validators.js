import { body, param, query } from 'express-validator';
import { isVoucherCodeRangeValid } from '../utils/voucherCodeRange.js';

export const voucherIdParam = [param('id').isMongoId().withMessage('Invalid voucher id')];

export const createVoucherValidators = [
  body('originalValue')
    .isFloat({ min: 1 })
    .withMessage('Voucher value must be at least 1'),
  body('type')
    .optional()
    .isIn(['FIXED_VALUE', 'GIFT_CARD', 'PERCENTAGE', 'PRODUCT', 'DEPARTMENT', 'CAMPAIGN'])
    .withMessage('Invalid voucher type'),
  body('expiryDate').isISO8601().withMessage('Expiry date must be valid').toDate(),
  body('issueDate').optional().isISO8601().withMessage('Issue date must be valid').toDate(),
  body('customer').optional({ nullable: true }).isMongoId().withMessage('Invalid customer id'),
  body('campaign').optional({ nullable: true }).isMongoId().withMessage('Invalid campaign id'),
  body('validStores').optional().isArray().withMessage('validStores must be an array'),
  body('validStores.*').isMongoId().withMessage('Invalid store id'),
  body('restrictions.notes').optional().isLength({ max: 500 }).withMessage('Notes too long'),
  body('restrictions.minPurchase').optional().isFloat({ min: 0 }).withMessage('minPurchase must be >= 0'),
  body('status').optional().isIn(['DRAFT', 'ACTIVE']).withMessage('New vouchers must be DRAFT or ACTIVE'),
];

export const updateVoucherValidators = [
  ...voucherIdParam,
  body('expiryDate').optional().isISO8601().withMessage('Expiry date must be valid').toDate(),
  body('customer').optional({ nullable: true }).isMongoId().withMessage('Invalid customer id'),
  body('campaign').optional({ nullable: true }).isMongoId().withMessage('Invalid campaign id'),
  body('validStores').optional().isArray().withMessage('validStores must be an array'),
  body('validStores.*').isMongoId().withMessage('Invalid store id'),
  body('restrictions.notes').optional().isLength({ max: 500 }).withMessage('Notes too long'),
  body('status').optional().isIn(['ACTIVE']).withMessage('Only activation (DRAFT to ACTIVE) is allowed here'),
];

export const validateVoucherValidators = [
  body('code').trim().notEmpty().withMessage('Voucher code is required'),
];

export const redeemVoucherValidators = [
  body('code').trim().notEmpty().withMessage('Voucher code is required'),
  body('amount').isFloat({ min: 0.01 }).withMessage('Amount must be at least 0.01'),
  body('posTransactionReference').trim().notEmpty().withMessage('POS transaction reference is required'),
  body('storeId').optional().isMongoId().withMessage('Invalid store id'),
  body('idempotencyKey').optional().isUUID().withMessage('Invalid idempotency key'),
  // Till PIN: required for customer-linked vouchers (enforced server-side),
  // skipped for bearer/paper vouchers. Loyalty tender for linked accounts.
  // Verification accepts 4–6 digits (legacy 6-digit PINs still authorise).
  body('pin').optional().trim().matches(/^\d{4,6}$/).withMessage('Payment PIN must be 4 to 6 digits'),
  body('loyaltyPoints').optional().isInt({ min: 0 }).withMessage('Loyalty points must be a whole number'),
  body('billTotal').optional().isFloat({ min: 0.01 }).withMessage('Bill total must be at least 0.01'),
  body('tenderMethod').optional().isIn(['CASH', 'VISA']).withMessage('Tender method must be CASH or VISA'),
  body('tenderAmount').optional().isFloat({ min: 0 }).withMessage('Tender amount cannot be negative'),
  body('tenderReference').optional().trim().isLength({ max: 120 }).withMessage('Tender reference too long'),
];

export const listVoucherValidators = [
  query('q').optional().trim(),
  query('status')
    .optional()
    .isIn(['DRAFT', 'ACTIVE', 'PARTIALLY_REDEEMED', 'FULLY_REDEEMED', 'EXPIRED', 'CANCELLED', 'SUSPENDED'])
    .withMessage('Invalid status'),
  query('store').optional().isMongoId().withMessage('Invalid store id'),
  query('campaign').optional().isMongoId().withMessage('Invalid campaign id'),
  query('from').optional().isISO8601().withMessage('from must be a valid date'),
  query('to').optional().isISO8601().withMessage('to must be a valid date'),
  query('codeFrom').optional().trim().isLength({ min: 1, max: 40 }).matches(/^[a-zA-Z0-9-]+$/).withMessage('Invalid starting voucher code'),
  query('codeTo').optional().trim().isLength({ min: 1, max: 40 }).matches(/^[a-zA-Z0-9-]+$/).withMessage('Invalid ending voucher code'),
  query('codeTo').custom((codeTo, { req }) => {
    const codeFrom = String(req.query.codeFrom || '').trim();
    const upperCodeTo = String(codeTo || '').trim();
    if (!isVoucherCodeRangeValid(codeFrom, upperCodeTo)) {
      throw new Error('Voucher code range must use the same code prefix, with the starting code not after the ending code');
    }
    return true;
  }),
  query('page').optional().isInt({ min: 1 }).withMessage('Invalid page'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Invalid limit'),
  query('sortBy').optional().isIn(['code', 'createdAt', 'expiryDate']).withMessage('Invalid voucher sort field'),
  query('sortOrder').optional().isIn(['asc', 'desc']).withMessage('Sort order must be asc or desc'),
];
