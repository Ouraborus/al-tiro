export type { CatalogRepository, CatalogSaveError } from './catalog-repository.js';
export type { SaveOutcome } from './save-result.js';
export type { SessionRepository } from './session-repository.js';
export type { CartRepository } from './cart-repository.js';
export type {
  BuyerPurchaseQuery,
  CheckoutRepository,
  CheckoutSaveRefusal,
  CheckoutSaveResult,
} from './checkout-repository.js';
export type { ReceiptRepository, ReceiptSaveResult } from './receipt-repository.js';
export { ApiKeyInUseError, type StoreRepository } from './store-repository.js';
export type { AuditCheckRepository, AuditCheckRecord, AuditOutcome } from './audit-check-repository.js';
export { EmailInUseError, type MerchantRepository } from './merchant-repository.js';
export { IdentityInUseError, type MerchantIdentityRepository } from './merchant-identity-repository.js';
export type { MerchantSessionRepository } from './merchant-session-repository.js';
export type { ReviewerAssignmentRepository } from './reviewer-assignment-repository.js';
export type {
  GlobalInvoiceBlockReason,
  GlobalInvoiceReissue,
  GlobalInvoiceRecord,
  GlobalInvoiceRepository,
  GlobalInvoiceStatus,
} from './global-invoice-repository.js';
export type { HourlySales, MetricsRepository, MetricsSample, MetricsWindow } from './metrics-repository.js';

import type { AuthAttemptStore } from '../auth-attempt-store.js';
import type { JobLease } from '../job-lease.js';
import type { ProviderEventStore } from '../provider-event-store.js';
import type { GlobalInvoiceRepository } from './global-invoice-repository.js';
import type { CartRepository } from './cart-repository.js';
import type { CatalogRepository } from './catalog-repository.js';
import type { CheckoutRepository } from './checkout-repository.js';
import type { ReceiptRepository } from './receipt-repository.js';
import type { SessionRepository } from './session-repository.js';
import type { AuditCheckRepository } from './audit-check-repository.js';
import type { MerchantRepository } from './merchant-repository.js';
import type { MerchantIdentityRepository } from './merchant-identity-repository.js';
import type { MerchantSessionRepository } from './merchant-session-repository.js';
import type { ReviewerAssignmentRepository } from './reviewer-assignment-repository.js';
import type { MetricsRepository } from './metrics-repository.js';
import type { StoreRepository } from './store-repository.js';

/** Every repository, as wired by the composition root. */
export interface Repositories {
  readonly catalog: CatalogRepository;
  readonly sessions: SessionRepository;
  readonly carts: CartRepository;
  readonly checkouts: CheckoutRepository;
  readonly receipts: ReceiptRepository;
  readonly stores: StoreRepository;
  readonly auditChecks: AuditCheckRepository;
  readonly merchants: MerchantRepository;
  /** External identities (Google) that can sign a merchant in (#117, ADR-0012). */
  readonly merchantIdentities: MerchantIdentityRepository;
  readonly merchantSessions: MerchantSessionRepository;
  /** Which stores each reviewer may verify (#336): a reviewer serves zero or more stores. */
  readonly reviewerAssignments: ReviewerAssignmentRepository;
  /** Fixed-window authentication attempts: hashed identity and IP keys (#110). */
  readonly authAttempts: AuthAttemptStore;
  /** Aggregated sales and check numbers, read from the other repositories' tables. */
  readonly metrics: MetricsRepository;
  /** Global invoice records per store and period (#125). */
  readonly globalInvoices: GlobalInvoiceRepository;
  /** Leases for scheduled work across API instances (#125). */
  readonly jobLeases: JobLease;
  /** Provider webhook delivery identities, so a duplicate is a database no-op (#222). */
  readonly providerEvents: ProviderEventStore;
}
