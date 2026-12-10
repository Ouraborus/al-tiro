import { Store, storeId } from '@al-tiro/domain';
import type { StoreProfile } from '../../application/ports/store-directory.js';
import type { Logger } from '../../application/ports/logger.js';
import type { AppConfig } from '../config.js';
import type { PasswordHasher } from '../../application/ports/password-hasher.js';
import { seedDemoCatalog } from '../seed/demo-catalog.js';
import { DEMO_ACCOUNT_PASSWORD, seedDemoSales } from '../seed/demo-sales.js';
import { LockPublishedAdminPassword } from '../../application/use-cases/admin/lock-published-admin-password.js';
import type { Payments } from './payments.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';

/** The legacy `store-katia` row retired by #340. Kept for its production evidence, never seeded. */
const RETIRED_STORE_ID = storeId('store-katia');

/** Logged at boot when the retired fixture has an owner (#332 ran first): left as it is. */
export const RETIRED_FIXTURE_OWNED_WARNING = 'retired store-katia fixture has an owner: left untouched';

export interface SeedingDeps {
  readonly config: AppConfig;
  readonly runtime: Runtime;
  readonly persistence: Persistence;
  readonly payments: Payments;
  readonly fixtures: readonly StoreProfile[];
  /** The merchant password hasher, so the seeded demo merchant can actually sign in (#108). */
  readonly passwords: PasswordHasher;
}

/**
 * Boots the demonstration store so the public demo always has somewhere to shop. It is stored
 * like any other store, so the same code path serves it; its payment mode is fixed by the fixture
 * (`demo` is always simulated). Also loads the demo catalog and enforces the live-payment
 * allowlist (#31).
 *
 * The team's real store is not a fixture any more (#340): it is registered at `/alta` and named in
 * `LIVE_PAYMENT_STORES`. The legacy `store-katia` row is archived once by migration 23; if #332
 * already gave it an owner the migration leaves it untouched and this boot logs one warning.
 */
export async function seedDeployment({
  config,
  runtime,
  persistence,
  payments,
  fixtures,
  passwords,
}: SeedingDeps): Promise<void> {
  const { clock, logger } = runtime;
  await seedFixtureStores(persistence.repositories, fixtures);
  await warnRetiredFixtureOwned(persistence.repositories, logger);
  // Only the allowed stores may be recorded live (#31): fix any record from before the policy.
  // HACKATHON(#31): remove after Hackatón México 2026
  await payments.enforceLivePayments.execute();
  // #359: outside local development, an admin still using the published demo password is locked
  // until the operator sets its own with the admin command (docs/OPERATIONS.md).
  if (config.adapters !== 'fake') {
    await new LockPublishedAdminPassword({
      merchants: persistence.repositories.merchants,
      sessions: persistence.repositories.merchantSessions,
      passwords,
      clock,
      logger,
      publishedPassword: DEMO_ACCOUNT_PASSWORD,
    }).execute();
  }
  if (config.seedDemoCatalog) {
    for (const store of fixtures) {
      const count = await seedDemoCatalog(persistence.repositories, store.id);
      if (count > 0) logger.info('demo catalog loaded (test data)', { storeId: store.id, products: count });
    }
  }
  // Demonstration sales (#108): a rolling week of data for the fictional store, so `/panel` has
  // something to show on any day. Off by default; the public demo opts in. The seed writes only
  // to `store-demo` and inserts only what is missing, so a restart never duplicates a row; the
  // maintenance job keeps the window rolling during the day (#293).
  if (!config.seedDemoSales) return;
  const demo = await seedDemoSales({
    repos: persistence.repositories,
    passwords,
    clock,
    includeAdmin: config.adapters === 'fake',
  });
  if (demo.skipped !== null) {
    logger.warn('demo sales seed skipped (test data)', {
      storeId: demo.storeId,
      reason: demo.skipped,
    });
    return;
  }
  if (demo.receipts > 0 || demo.checks > 0) {
    logger.info('demo sales loaded (test data)', {
      storeId: demo.storeId,
      merchantId: demo.merchantId,
      receipts: demo.receipts,
      checks: demo.checks,
    });
  }
}

/**
 * The legacy row is evidence (#340): when #332 already made someone its owner, migration 23 leaves
 * it untouched on purpose and this warning tells the operator. An ownerless row was archived by
 * the migration, so there is nothing to warn about.
 */
async function warnRetiredFixtureOwned(repos: Persistence['repositories'], logger: Logger): Promise<void> {
  const retired = await repos.stores.findById(RETIRED_STORE_ID);
  if (retired === null || retired.merchantId === null) return;
  logger.warn(RETIRED_FIXTURE_OWNED_WARNING, {
    storeId: retired.id,
    merchantId: retired.merchantId,
  });
}

async function seedFixtureStores(
  repos: Persistence['repositories'],
  fixtures: readonly StoreProfile[],
): Promise<void> {
  for (const fixture of fixtures) {
    const existing = await repos.stores.findById(fixture.id);
    // A durable database may hold the mode or account from an earlier boot (the real store used
    // to be the `demo` one): keep the store and its catalog, but bring its payment mode and
    // account up to date with the deployment. Fixtures never carry a provider account (#340).
    if (existing) {
      if (existing.paymentMode === fixture.paymentMode && existing.paymentAccount === null) continue;
      await repos.stores.save(
        Store.restore({
          ...existing.toSnapshot(),
          paymentMode: fixture.paymentMode,
          paymentAccount: null,
        }),
      );
      continue;
    }
    await repos.stores.save(
      Store.restore({
        id: fixture.id,
        name: fixture.name,
        branch: null,
        entryCode: fixture.entryCode,
        paymentMode: fixture.paymentMode,
        createdAt: new Date(0),
        paymentAccount: null,
      }),
    );
  }
}
