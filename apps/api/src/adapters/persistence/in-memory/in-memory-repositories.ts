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
import { InMemoryReceiptRepository } from './in-memory-receipt-repository.js';
import { InMemoryStoreRepository } from './in-memory-store-repository.js';
import { InMemorySessionRepository } from './in-memory-session-repository.js';
import { InMemoryStaffTokenRepository } from './in-memory-staff-token-repository.js';

/** All in-memory repositories (tests, `ADAPTERS=fake` without a database file). */
export function inMemoryRepositories(): Repositories {
  const receipts = new InMemoryReceiptRepository();
  const auditChecks = new InMemoryAuditCheckRepository();
  return {
    catalog: new InMemoryCatalogRepository(),
    sessions: new InMemorySessionRepository(),
    carts: new InMemoryCartRepository(),
    checkouts: new InMemoryCheckoutRepository(),
    receipts,
    stores: new InMemoryStoreRepository(),
    auditChecks,
    merchants: new InMemoryMerchantRepository(),
    merchantIdentities: new InMemoryMerchantIdentityRepository(),
    merchantSessions: new InMemoryMerchantSessionRepository(),
    authAttempts: new InMemoryAuthAttemptStore(),
    staffTokens: new InMemoryStaffTokenRepository(),
    // Reads the same instances the receipt and check use cases write through.
    metrics: new InMemoryMetricsRepository({ receipts, auditChecks }),
    globalInvoices: new InMemoryGlobalInvoiceRepository(),
    jobLeases: new InMemoryJobLease(),
  };
}
