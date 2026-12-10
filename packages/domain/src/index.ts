/**
 * @al-tiro/domain — public API of the business core.
 *
 * Rules (AGENTS.md §2): no I/O, no frameworks, no third-party dependencies.
 * Time, ids and randomness are injected through the ports in `shared/ports`.
 */
export * from './shared/result.js';
export * from './shared/ids.js';
export * from './shared/ports.js';
export * from './events/events.js';
export * from './money/money.js';
export * from './money/decimal-text.js';
export * from './pricing/discount.js';
export * from './barcode/barcode.js';
export * from './catalog/product.js';
export * from './invoicing/tax-profile.js';
export * from './cart/cart.js';
export * from './session/shopping-session.js';
export * from './checkout/checkout.js';
export * from './receipt/receipt.js';
export * from './audit/audit-policy.js';
export * from './merchant/entry-code.js';
export * from './merchant/payment-account.js';
export * from './merchant/store.js';
export * from './merchant/invoicing-setup.js';
export * from './merchant/account-role.js';
export * from './merchant/merchant.js';
export * from './merchant/reviewer-assignment.js';
export * from './merchant/merchant-identity.js';
export * from './merchant/merchant-session.js';
export * from './invoicing/fiscal-identity.js';
export * from './shared/mexican-time-zone.js';
export * from './invoicing/global-period.js';
export * from './invoicing/global-invoice.js';
export * from './invoicing/cancellation.js';
