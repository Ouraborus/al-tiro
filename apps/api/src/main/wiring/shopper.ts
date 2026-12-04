import type { Router } from 'express';
import { HashedStaffTokens } from '../../adapters/auth/hashed-staff-tokens.js';
import { RepositoryStaffAuthenticator } from '../../adapters/auth/repository-staff-authenticator.js';
import { StaticStaffAuthenticator } from '../../adapters/auth/static-staff-authenticator.js';
import type { SimulatePayment, SimulateSessionPayment } from '../../adapters/http/dev-routes.js';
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
    ...(overrides.sseHeartbeatMs === undefined ? {} : { sseHeartbeatMs: overrides.sseHeartbeatMs }),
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
    // Repository-issued staff tokens first (#191); the environment list is the deprecated
    // bootstrap fallback that keeps the demo working without a database write.
    auth: new RepositoryStaffAuthenticator({
      tokens: repos.staffTokens,
      secrets: new HashedStaffTokens(),
      clock,
      fallback: new StaticStaffAuthenticator(
        config.staffTokens.map((t) => ({ token: t.token, storeId: storeId(t.storeId) })),
      ),
    }),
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

/** The scriptable stand-in for the shopper's bank: only a demo store may be told to settle. */
export interface PaymentSimulation {
  readonly simulatePayment: SimulatePayment;
  readonly simulateSessionPayment: SimulateSessionPayment;
}

export function wirePaymentSimulation({
  persistence,
  payments,
}: Pick<ShopperRouterDeps, 'persistence' | 'payments'>): PaymentSimulation {
  const { checkouts } = persistence.repositories;
  /** Only a store in demo mode resolves to the simulated gateway; anything else is refused. */
  const isDemoStore = async (id: Parameters<typeof payments.gateways.forStore>[0]): Promise<boolean> => {
    const gateway = await payments.gateways.forStore(id);
    return gateway.ok && gateway.value === payments.fakeGateway;
  };
  const simulatePayment: SimulatePayment = async (paymentRequestId, outcome) => {
    const checkout = await checkouts.findByPaymentRequestId(paymentRequestId);
    if (!checkout || !(await isDemoStore(checkout.storeId))) return null;
    const webhook = payments.fakeGateway.settle(paymentRequestId, { type: outcome });
    return payments.handleWebhook.execute(checkout.storeId, webhook);
  };
  return {
    simulatePayment,
    simulateSessionPayment: async (sessionId, outcome) => {
      const checkout = await checkouts.findLatestBySessionId(sessionId);
      return checkout?.paymentRequest ? simulatePayment(checkout.paymentRequest.id, outcome) : null;
    },
  };
}
