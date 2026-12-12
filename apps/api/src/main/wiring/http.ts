import { existsSync } from 'node:fs';
import type { DiscountPolicy, StoreId } from '@al-tiro/domain';
import type { Express } from 'express';
import { createHttpApp } from '../../adapters/http/create-http-app.js';
import {
  devRoutes,
  type SimulatePayment,
  type SimulateSessionPayment,
} from '../../adapters/http/dev-routes.js';
import { landingRoutes } from '../../adapters/http/landing-routes.js';
import { webhookRoutes } from '../../adapters/http/webhook-routes.js';
import { InMemoryLandingMedia } from '../../adapters/media/in-memory-landing-media.js';
import { MountedLandingMedia } from '../../adapters/media/mounted-landing-media.js';
import type { Logger } from '../../application/ports/logger.js';
import type { AppConfig } from '../config.js';
import type { Auth } from './auth.js';
import type { Invoicing } from './invoicing.js';
import { adminRouter } from './admin.js';
import { merchantRouter, storeRouter } from './merchant.js';
import type { Payments } from './payments.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';
import { shopperRouter, staffRouter, buyerRouter } from './shopper.js';
import type { CompositionOverrides } from './types.js';

export interface HttpDeps {
  readonly config: AppConfig;
  readonly overrides: CompositionOverrides;
  readonly runtime: Runtime;
  readonly persistence: Persistence;
  readonly payments: Payments;
  readonly auth: Auth;
  readonly invoicing: Invoicing;
  /** Catalog templates `/alta` may copy into a new store (#296); empty in production. */
  readonly catalogTemplateStoreIds: readonly StoreId[];
  /** The deployment's discount policy (#330): the demo discount in debug, nothing in production. */
  readonly discounts: DiscountPolicy;
}

/**
 * Mounts every router and the process-level HTTP concerns onto one Express app: the webhook needs
 * the raw body, so it goes in before the JSON parser; everything else is a JSON API router.
 */
export function wireHttp({
  config,
  overrides,
  runtime,
  persistence,
  payments,
  auth,
  invoicing,
  catalogTemplateStoreIds,
  discounts,
}: HttpDeps): Express {
  const { clock, logger, counters } = runtime;
  const simulation = paymentSimulation(persistence, payments);
  const pwa = config.pwaDistPath !== null ? pwaDist(config.pwaDistPath, logger) : null;
  /**
   * Landing media (#362): with `MEDIA_PATH` the real adapter reads the disk on every request;
   * without it the fake answers `[]` and `/media` is not mounted at all. Both are composed here,
   * never imported by a route.
   */
  const media =
    config.mediaPath === null
      ? new InMemoryLandingMedia()
      : new MountedLandingMedia({ rootPath: config.mediaPath, logger });
  const app = createHttpApp({
    clock,
    adapters: config.adapters,
    build: config.build,
    instanceId: runtime.instanceId,
    startedAt: runtime.startedAt,
    counters: () => counters.snapshot(),
    jobs: () => runtime.jobRuns.snapshot(),
    webhook: payments.webhookStatus,
    database: config.databasePath === ':memory:' ? 'memory' : 'file',
    secrets: config.secrets === null ? 'memory' : 'encrypted',
    needsReview: () => persistence.repositories.checkouts.countNeedsReview(),
    logger,
    allowedOrigins: config.allowedOrigins,
    ...(pwa ? { pwa } : {}),
    ...(config.mediaPath === null ? {} : { media: { rootPath: config.mediaPath } }),
    rawRouters: [webhookRoutes({ handleWebhook: payments.handleWebhook })],
    routers: [
      landingRoutes(media),
      shopperRouter({ config, overrides, runtime, persistence, payments, auth, discounts }),
      buyerRouter({ runtime, persistence, auth }),
      staffRouter({ config, runtime, persistence, payments, auth }),
      devRoutes(simulation.simulatePayment, simulation.simulateSessionPayment),
      merchantRouter({
        config,
        runtime,
        persistence,
        payments,
        auth,
        invoicing,
        catalogTemplateStoreIds,
      }),
      adminRouter({ runtime, persistence, auth, payments }),
      storeRouter({ runtime, persistence, payments, auth, catalogTemplateStoreIds }),
    ],
  });
  return app;
}

function pwaDist(path: string, logger: Logger): { distPath: string } | null {
  if (existsSync(path)) return { distPath: path };
  logger.warn('PWA_DIST_PATH does not exist; the API will not serve the PWA', { path });
  return null;
}

/**
 * The scriptable stand-in for the shopper's bank. Only a checkout **created as simulated** may be
 * settled here (#397): the guard is the checkout's immutable flag, never the store's current
 * payment mode, so a real checkout can never be marked paid from the development route, and a
 * simulated settlement never resolves the store's live gateway or touches real credentials.
 *
 * HACKATHON(#31): remove after Hackatón México 2026 (judges' no-money demo of the real flow).
 */
function paymentSimulation(
  persistence: Persistence,
  payments: Payments,
): {
  readonly simulatePayment: SimulatePayment;
  readonly simulateSessionPayment: SimulateSessionPayment;
} {
  const { checkouts } = persistence.repositories;
  const simulatePayment: SimulatePayment = async (paymentRequestId, outcome) => {
    const checkout = await checkouts.findByPaymentRequestId(paymentRequestId);
    if (!checkout) return null;
    // Typed refusal, no settlement: a real checkout is not the demo bank's business.
    if (!checkout.simulated) return { refused: 'not-simulated' };
    // The simulated bank answers a typed result for a request it no longer knows (restart) or one
    // already settled with another outcome: the dev route answers 409 instead of a 500 (#295).
    const settled = payments.fakeGateway.settle(paymentRequestId, { type: outcome });
    if (!settled.ok) return { refused: settled.error };
    return payments.handleWebhook.executeSimulated(checkout.storeId, settled.value);
  };
  return {
    simulatePayment,
    simulateSessionPayment: async (sessionId, outcome) => {
      const checkout = await checkouts.findLatestBySessionId(sessionId);
      return checkout?.paymentRequest ? simulatePayment(checkout.paymentRequest.id, outcome) : null;
    },
  };
}
