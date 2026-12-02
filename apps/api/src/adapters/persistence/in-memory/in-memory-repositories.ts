import type { Repositories } from '../../../application/ports/repositories/index.js';
import { InMemoryAuditCheckRepository } from './in-memory-audit-check-repository.js';
import { InMemoryMerchantRepository } from './in-memory-merchant-repository.js';
import { InMemoryMerchantSessionRepository } from './in-memory-merchant-session-repository.js';
import { InMemoryCartRepository } from './in-memory-cart-repository.js';
import { InMemoryCatalogRepository } from './in-memory-catalog-repository.js';
import { InMemoryCheckoutRepository } from './in-memory-checkout-repository.js';
import { InMemoryReceiptRepository } from './in-memory-receipt-repository.js';
import { InMemoryStoreRepository } from './in-memory-store-repository.js';
import { InMemorySessionRepository } from './in-memory-session-repository.js';

/** All in-memory repositories (tests, `ADAPTERS=fake` without a database file). */
export function inMemoryRepositories(): Repositories {
  return {
    catalog: new InMemoryCatalogRepository(),
    sessions: new InMemorySessionRepository(),
    carts: new InMemoryCartRepository(),
    checkouts: new InMemoryCheckoutRepository(),
    receipts: new InMemoryReceiptRepository(),
    stores: new InMemoryStoreRepository(),
    auditChecks: new InMemoryAuditCheckRepository(),
    merchants: new InMemoryMerchantRepository(),
    merchantSessions: new InMemoryMerchantSessionRepository(),
  };
}
