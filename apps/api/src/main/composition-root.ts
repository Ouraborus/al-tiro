import { demoDiscount, noDiscounts, type StoreId } from '@al-tiro/domain';
import { MISSING_PRODUCTION_SECRETS_MESSAGE, type AppConfig } from './config.js';
import { fixtureStores } from './demo-store.js';
import { wireAuth } from './wiring/auth.js';
import { wireHttp } from './wiring/http.js';
import { wireInvoicing } from './wiring/invoicing.js';
import { wireMaintenance } from './wiring/maintenance.js';
import { wirePayments } from './wiring/payments.js';
import { wirePersistence } from './wiring/persistence.js';
import { warnRetiredEnv } from './wiring/retired-env.js';
import { wireRuntime } from './wiring/runtime.js';
import { seedDeployment } from './wiring/seeding.js';
import type { ComposedApp, CompositionOverrides } from './wiring/types.js';

export type { ComposedApp, CompositionOverrides };

/**
 * The only place where adapters are chosen and wired (AGENTS.md §2.5).
 * `fake`: everything runs locally; the demo store charges through the fake provider.
 * `sandbox` / `production`: the real pey adapter, with the merchant's own API key (#8).
 *
 * It reads as a table of contents: one wiring module per area (runtime primitives, persistence,
 * payments, invoicing, maintenance, auth, HTTP app, boot seeding). Each takes typed inputs and
 * returns a typed object, so it can be built and tested without the rest of the composition.
 */
export function composeApp(config: AppConfig, overrides: CompositionOverrides = {}): ComposedApp {
  // Belt and braces for the config guard: no composition may run production on in-memory
  // merchant secrets, because the store record would outlive the credentials (#177).
  if (config.adapters === 'production' && config.secrets === null) {
    throw new Error(MISSING_PRODUCTION_SECRETS_MESSAGE);
  }

  const runtime = wireRuntime(overrides);
  // Retired deployment configuration (#336) is only a warning: the service must keep booting.
  warnRetiredEnv(runtime.logger, overrides.env ?? process.env);
  const persistence = wirePersistence(config, overrides);
  const payments = wirePayments({ config, overrides, runtime, persistence });
  const invoicing = wireInvoicing({ config, runtime, persistence });
  // Auth first: the maintenance wiring reuses its password hasher for the rolling demo seed (#293).
  const auth = wireAuth({ config, runtime, persistence });
  const maintenance = wireMaintenance({
    config,
    runtime,
    persistence,
    payments,
    invoicing,
    passwords: auth.passwords,
  });
  /**
   * The two demonstration stores, offered on the landing page and seeded at boot. They are demo
   * data, so they only exist in the debug environment (ADR-0021): a production tenant deployment
   * starts empty and registers its own store.
   */
  const fixtures = config.appEnv === 'debug' ? fixtureStores({ realPayments: config.pey !== null }) : [];
  /**
   * The catalogs `/alta` may copy into a new store (#296): only the fictional `demo` fixture and
   * only in the debug environment (ADR-0021). A production tenant deployment offers none, so a
   * registered store starts with an empty catalog; the team's real-money store is never a
   * template.
   */
  const catalogTemplateStoreIds: readonly StoreId[] =
    config.appEnv === 'debug'
      ? fixtures.filter((fixture) => fixture.entryCode === 'demo').map((fixture) => fixture.id)
      : [];
  /**
   * The deployment's discount policy (#330, ADR-0024): one instance per process, built here and
   * injected into the use cases — never imported from a module. A debug deployment charges the
   * demo amount; a production deployment builds `noDiscounts`, so it cannot discount anything.
   */
  const discounts = config.demoDiscountCharge ? demoDiscount(config.demoDiscountCharge) : noDiscounts;
  const app = wireHttp({
    config,
    overrides,
    runtime,
    persistence,
    payments,
    auth,
    invoicing,
    fixtures,
    catalogTemplateStoreIds,
    discounts,
  });
  const ready = seedDeployment({
    config,
    runtime,
    persistence,
    payments,
    fixtures,
    passwords: auth.passwords,
  });

  return {
    app,
    repositories: persistence.repositories,
    reconcile: payments.reconcile,
    maintenance,
    fakeGateway: payments.fakeGateway,
    fakePaymentAccountVerifier: payments.fakePaymentAccountVerifier,
    fakeGoogleIdentityVerifier: auth.fakeGoogleIdentityVerifier,
    secrets: payments.secrets,
    sseClients: runtime.sseClients,
    logger: runtime.logger,
    instanceId: runtime.instanceId,
    jobRuns: runtime.jobRuns,
    counters: runtime.counters,
    invoicing: invoicing.gateway,
    ready,
    close: persistence.close,
  };
}
