import type { Router } from 'express';
import { AccountStaffAuthenticator } from '../../adapters/auth/account-staff-authenticator.js';
import { buyerRoutes } from '../../adapters/http/buyer-routes.js';
import { shopperRoutes } from '../../adapters/http/shopper-routes.js';
import { staffRoutes } from '../../adapters/http/staff-routes.js';
import { RecordAuditCheck } from '../../application/use-cases/audit/record-audit-check.js';
import { ReadAuditSummary } from '../../application/use-cases/audit/read-audit-summary.js';
import { ReadRecentDifferences } from '../../application/use-cases/audit/read-recent-differences.js';
import { ReadStaffReceipt } from '../../application/use-cases/audit/read-staff-receipt.js';
import { ListNeedsReviewPayments } from '../../application/use-cases/payments/list-needs-review-payments.js';
import { ShopperReceipt } from '../../application/use-cases/receipts/shopper-receipt.js';
import { CreateCheckout } from '../../application/use-cases/shopping/create-checkout.js';
import { ListBuyerPurchases } from '../../application/use-cases/shopping/list-buyer-purchases.js';
import { ReadBuyerPurchase } from '../../application/use-cases/shopping/read-buyer-purchase.js';
import { ShopperCart } from '../../application/use-cases/shopping/shopper-cart.js';
import { StartSession } from '../../application/use-cases/shopping/start-session.js';
import { VerifyReceipt } from '../../application/use-cases/verify-receipt/verify-receipt.js';
import { RiskBasedAuditPolicy, type DiscountPolicy } from '@al-tiro/domain';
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
  /** The deployment's discount policy (#330), injected by the composition root. */
  readonly discounts: DiscountPolicy;
}

/** The anonymous shopper journey: enter store, scan and cart, check out, read the receipt, exit pass. */
export function shopperRouter({
  overrides,
  runtime,
  persistence,
  payments,
  auth,
  fixtures,
  discounts,
}: ShopperRouterDeps): Router {
  const { clock, ids, events } = runtime;
  const repos = persistence.repositories;
  return shopperRoutes({
    startSession: new StartSession({ repos, stores: persistence.directory, clock, secureIds: ids }),
    accounts: auth.merchantAuth,
    throttle: auth.throttle,
    cart: new ShopperCart({ repos, stores: persistence.directory, clock, discounts }),
    createCheckout: new CreateCheckout({
      repos,
      stores: persistence.directory,
      gateways: payments.gateways,
      clock,
      ids,
      events,
      logger: runtime.logger,
      counters: runtime.counters,
      discounts,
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
 * Staff verification: the signed-in account's session authenticates the store, whether it is a
 * reviewer's or the seller that owns it (#337); the scan either produces an exit pass or a recorded
 * audit check, and operations see the checkouts waiting for a human (#180).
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
    // The unified account session (ADR-0020) is the only staff credential: a reviewer resolves to
    // its assignments and a seller to every store it owns (#337); buyers and admins never resolve.
    auth: new AccountStaffAuthenticator(auth.merchantAuth, repos.reviewerAssignments, repos.stores),
    stores: repos.stores,
    receipts: repos.receipts,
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

/**
 * The signed-in shopper's purchase history (#342). A buyer account session (cookie or bearer) is
 * the credential; the same session a shopper signs in with at `/entrar`, so no new transport.
 */
export function buyerRouter({
  runtime,
  persistence,
  auth,
}: Pick<ShopperRouterDeps, 'runtime' | 'persistence' | 'auth'>): Router {
  const repos = persistence.repositories;
  const purchases = {
    checkouts: repos.checkouts,
    stores: persistence.directory,
    receipts: repos.receipts,
    clock: runtime.clock,
  };
  return buyerRoutes({
    accounts: auth.merchantAuth,
    listPurchases: new ListBuyerPurchases(purchases),
    readPurchase: new ReadBuyerPurchase(purchases),
  });
}
