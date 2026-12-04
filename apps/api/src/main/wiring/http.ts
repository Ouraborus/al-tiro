import { existsSync } from 'node:fs';
import type { Express } from 'express';
import { createHttpApp } from '../../adapters/http/create-http-app.js';
import {
  devRoutes,
  type SimulatePayment,
  type SimulateSessionPayment,
} from '../../adapters/http/dev-routes.js';
import { webhookRoutes } from '../../adapters/http/webhook-routes.js';
import type { Logger } from '../../application/ports/logger.js';
import type { StoreProfile } from '../../application/ports/store-directory.js';
import type { AppConfig } from '../config.js';
import type { Auth } from './auth.js';
import type { Invoicing } from './invoicing.js';
import { merchantRouter, storeRouter } from './merchant.js';
import type { Payments } from './payments.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';
import { shopperRouter, staffRouter, wirePaymentSimulation } from './shopper.js';
import type { CompositionOverrides } from './types.js';

export interface HttpDeps {
  readonly config: AppConfig;
  readonly overrides: CompositionOverrides;
  readonly runtime: Runtime;
  readonly persistence: Persistence;
  readonly payments: Payments;
  readonly auth: Auth;
  readonly invoicing: Invoicing;
  readonly fixtures: readonly StoreProfile[];
}

/** The Express app plus the two scripted payment outcomes the dev routes can trigger. */
export interface HttpLayer {
  readonly app: Express;
  readonly simulatePayment: SimulatePayment;
  readonly simulateSessionPayment: SimulateSessionPayment;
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
  fixtures,
}: HttpDeps): HttpLayer {
  const { clock, logger, counters } = runtime;
  const simulation = wirePaymentSimulation({ persistence, payments });
  const pwa = config.pwaDistPath !== null ? pwaDist(config.pwaDistPath, logger) : null;
  const app = createHttpApp({
    clock,
    adapters: config.adapters,
    build: config.build,
    startedAt: runtime.startedAt,
    counters: () => counters.snapshot(),
    webhook: payments.webhookStatus,
    database: config.databasePath === ':memory:' ? 'memory' : 'file',
    secrets: config.secrets === null ? 'memory' : 'encrypted',
    needsReview: () => persistence.repositories.checkouts.countNeedsReview(),
    logger,
    allowedOrigins: config.allowedOrigins,
    ...(pwa ? { pwa } : {}),
    rawRouters: [webhookRoutes({ handleWebhook: payments.handleWebhook })],
    routers: [
      shopperRouter({ config, overrides, runtime, persistence, payments, auth, fixtures }),
      staffRouter({ config, runtime, persistence, payments, auth }),
      devRoutes(simulation.simulatePayment, simulation.simulateSessionPayment),
      merchantRouter({ config, runtime, persistence, payments, auth, invoicing }),
      storeRouter({ runtime, persistence, payments, auth }),
    ],
  });
  return { app, ...simulation };
}

function pwaDist(path: string, logger: Logger): { distPath: string } | null {
  if (existsSync(path)) return { distPath: path };
  logger.warn('PWA_DIST_PATH does not exist; the API will not serve the PWA', { path });
  return null;
}
