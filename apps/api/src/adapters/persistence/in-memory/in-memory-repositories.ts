import { InMemoryGlobalInvoiceRepository, InMemoryJobLease } from './in-memory-global-invoices.js';
import type { Repositories } from '../../../application/ports/repositories/index.js';
import { InMemoryAuditCheckRepository } from './in-memory-audit-check-repository.js';
import { InMemoryAuthAttemptStore } from './in-memory-auth-attempt-store.js';
import { InMemoryMerchantIdentityRepository } from './in-memory-merchant-identity-repository.js';
import { InMemoryMerchantRepository } from './in-memory-merchant-repository.js';
import { InMemoryMerchantSessionRepository } from './in-memory-merchant-session-repository.js';
import { InMemoryCartRepository } from './in-memory-cart-repository.js';
import { InMemoryCatalogRepository } from './in-memory-catalog-repository.js';
import { InMemoryCheckoutRepository } from './in-memory-checkout-repository.js';
import { InMemoryMetricsRepository } from './in-memory-metrics-repository.js';
import { InMemoryProviderEventStore } from './in-memory-provider-event-store.js';
import { InMemoryPurchaseData } from './in-memory-purchase-data.js';
import { InMemoryReceiptRepository } from './in-memory-receipt-repository.js';
import { InMemoryReviewerAssignmentRepository } from './in-memory-reviewer-assignment-repository.js';
import { InMemoryStoreRepository } from './in-memory-store-repository.js';
import { InMemorySessionRepository } from './in-memory-session-repository.js';

/** All in-memory repositories (tests, `ADAPTERS=fake` without a database file). */
export function inMemoryRepositories(): Repositories {
  // The four shopper-purchase adapters share one in-memory store, the way the SQLite adapters
  // share one database file: retention dates a cart by its session and deletes a receipt together
  // with its paid checkout (#105).
  const purchaseData = new InMemoryPurchaseData();
  const receipts = new InMemoryReceiptRepository(purchaseData);
  const auditChecks = new InMemoryAuditCheckRepository();
  return {
    catalog: new InMemoryCatalogRepository(),
    sessions: new InMemorySessionRepository(purchaseData),
    carts: new InMemoryCartRepository(purchaseData),
    checkouts: new InMemoryCheckoutRepository(purchaseData),
    receipts,
    stores: new InMemoryStoreRepository(),
    auditChecks,
    merchants: new InMemoryMerchantRepository(),
    merchantIdentities: new InMemoryMerchantIdentityRepository(),
    merchantSessions: new InMemoryMerchantSessionRepository(),
    reviewerAssignments: new InMemoryReviewerAssignmentRepository(),
    authAttempts: new InMemoryAuthAttemptStore(),
    // Reads the same instances the receipt and check use cases write through.
    metrics: new InMemoryMetricsRepository({ receipts, auditChecks }),
    globalInvoices: new InMemoryGlobalInvoiceRepository(),
    jobLeases: new InMemoryJobLease(),
    providerEvents: new InMemoryProviderEventStore(),
  };
}
