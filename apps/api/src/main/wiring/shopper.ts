import type { Router } from 'express';
import {
  AccountStaffAuthenticator,
  CompositeStaffAuthenticator,
} from '../../adapters/auth/account-staff-authenticator.js';
import { HashedStaffTokens } from '../../adapters/auth/hashed-staff-tokens.js';
import { RepositoryStaffAuthenticator } from '../../adapters/auth/repository-staff-authenticator.js';
import { StaticStaffAuthenticator } from '../../adapters/auth/static-staff-authenticator.js';
import { shopperRoutes } from '../../adapters/http/shopper-routes.js';
import { staffRoutes } from '../../adapters/http/staff-routes.js';
import { RecordAuditCheck } from '../../application/use-cases/audit/record-audit-check.js';
import { ReadAuditSummary } from '../../application/use-cases/audit/read-audit-summary.js';
import { ReadRecentDifferences } from '../../application/use-cases/audit/read-recent-differences.js';
import { ReadStaffReceipt } from '../../application/use-cases/audit/read-staff-receipt.js';
import { ListNeedsReviewPayments } from '../../application/use-cases/payments/list-needs-review-payments.js';
import { ShopperReceipt } from '../../application/use-cases/receipts/shopper-receipt.js';
import { CreateCheckout } from '../../application/use-cases/shopping/create-checkout.js';
import { ShopperCart } from '../../application/use-cases/shopping/shopper-cart.js';
import { StartSession } from '../../application/use-cases/shopping/start-session.js';
import { StaffSignIn } from '../../application/use-cases/staff/staff-sign-in.js';
import { VerifyReceipt } from '../../application/use-cases/verify-receipt/verify-receipt.js';
import { RiskBasedAuditPolicy, storeId } from '@al-tiro/domain';
import type { StoreProfile } from '../../application/ports/store-directory.js';
import type { AppConfig } from '../config.js';
import type { Auth } from './auth.js';
import type { Payments } from './payments.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';
import type { CompositionOverrides } from './types.js';

export interface ShopperRouterDeps {
  readonly config: AppConfig;
  readonly overrides: CompositionOverrides;
  readonly runtime: Runtime;
  readonly persistence: Persistence;
  readonly payments: Payments;
  readonly auth: Auth;
  readonly fixtures: readonly StoreProfile[];
}

/** The anonymous shopper journey: enter store, scan and cart, check out, read the receipt, exit pass. */
export function shopperRouter({
  overrides,
  runtime,
  persistence,
  payments,
  auth,
  fixtures,
}: ShopperRouterDeps): Router {
  const { clock, ids, events } = runtime;
  const repos = persistence.repositories;
  return shopperRoutes({
    startSession: new StartSession({ repos, stores: persistence.directory, clock, secureIds: ids }),
    accounts: auth.merchantAuth,
    throttle: auth.throttle,
    cart: new ShopperCart({ repos, stores: persistence.directory, clock }),
    createCheckout: new CreateCheckout({
      repos,
      stores: persistence.directory,
      gateways: payments.gateways,
      clock,
      ids,
      events,
      logger: runtime.logger,
      counters: runtime.counters,
    }),
    receipts: new ShopperReceipt({ repos, qr: payments.qr, clock }),
    events,
    demoStores: fixtures.map(({ name, entryCode, paymentMode }) => ({
      name,
      entryCode,
      paymentMode,
    })),
    ...(overrides.sseHeartbeatMs ? { sseHeartbeatMs: overrides.sseHeartbeatMs } : {}),
    sseClients: runtime.sseClients,
  });
}

/**
 * Staff verification: one staff token authenticates the store; the scan either produces an exit
 * pass or a recorded audit check, and operations see the checkouts waiting for a human (#180).
 */
export function staffRouter({
  config,
  runtime,
  persistence,
  payments,
  auth,
}: Pick<ShopperRouterDeps, 'config' | 'runtime' | 'persistence' | 'payments' | 'auth'>): Router {
  const { clock, ids, events, random } = runtime;
  const repos = persistence.repositories;
  return staffRoutes({
    // Two credentials reach the staff endpoints, in this order: a store-scoped staff token
    // (repository-issued #191, with the deprecated env bootstrap as fallback) and the unified
    // reviewer account session (ADR-0020). Neither is interchangeable with the other roles.
    auth: new CompositeStaffAuthenticator([
      new RepositoryStaffAuthenticator({
        tokens: repos.staffTokens,
        secrets: new HashedStaffTokens(),
        clock,
        fallback: new StaticStaffAuthenticator(
          config.staffTokens.map((t) => ({ token: t.token, storeId: storeId(t.storeId) })),
        ),
      }),
      new AccountStaffAuthenticator(auth.merchantAuth),
    ]),
    stores: repos.stores,
    signIn: new StaffSignIn({ stores: persistence.directory, credentials: auth.staffCredentials }),
    throttle: auth.throttle,
    verifyReceipt: new VerifyReceipt({
      qr: payments.qr,
      receipts: repos.receipts,
      checkouts: repos.checkouts,
      catalog: repos.catalog,
      auditChecks: repos.auditChecks,
      audit: new RiskBasedAuditPolicy(random),
      clock,
      events,
    }),
    recordAuditCheck: new RecordAuditCheck({
      checks: repos.auditChecks,
      receipts: repos.receipts,
      clock,
      ids,
    }),
    readAuditSummary: new ReadAuditSummary({ checks: repos.auditChecks, clock }),
    readRecentDifferences: new ReadRecentDifferences({
      checks: repos.auditChecks,
      clock,
      retentionDays: config.auditEvidenceRetentionDays,
    }),
    readStaffReceipt: new ReadStaffReceipt({ receipts: repos.receipts }),
    listNeedsReviewPayments: new ListNeedsReviewPayments({ checkouts: repos.checkouts, clock }),
  });
}
