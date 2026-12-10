/**
 * @al-tiro/contracts — HTTP contracts shared by the API and the PWA.
 * Schemas are runtime validators (zod/mini) and TypeScript types at once.
 */
export * from './schemas/primitives.js';
export * from './schemas/pricing.js';
export * from './schemas/cart.js';
export * from './schemas/session.js';
export * from './schemas/checkout.js';
export * from './schemas/buyer.js';
export * from './schemas/receipt.js';
export * from './schemas/staff.js';
export * from './schemas/store.js';
export * from './schemas/landing.js';
export * from './schemas/merchant.js';
export * from './schemas/admin.js';
export * from './schemas/metrics.js';
export * from './schemas/invoicing.js';
export * from './schemas/catalog.js';
export * from './schemas/operations.js';
export * from './schemas/errors.js';
export * from './endpoints.js';
export { buildOpenApiDocument, statusForError } from './openapi.js';
