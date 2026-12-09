import { Store, defaultSecretRef, paymentAccount, type PaymentAccount } from '@al-tiro/domain';
import type { StoreProfile } from '../../application/ports/store-directory.js';
import type { AppConfig } from '../config.js';
import { KATIA_STORE } from '../demo-store.js';
import type { PasswordHasher } from '../../application/ports/password-hasher.js';
import { ProvisionReviewers } from '../../application/use-cases/merchant/provision-reviewers.js';
import { ProvisionSellers } from '../../application/use-cases/merchant/provision-sellers.js';
import { seedDemoCatalog } from '../seed/demo-catalog.js';
import { seedDemoSales } from '../seed/demo-sales.js';
import type { Payments } from './payments.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';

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
 * Boots the demonstration stores so the public demo always has somewhere to shop. They are
 * stored like any other store, so the same code path serves them; their payment mode is fixed
 * by the fixture (`demo` is always simulated, `katia` is real when pey credentials exist).
 * Also loads the demo catalog and enforces the live-payment allowlist (#31).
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
  await seedFixtureStores(persistence.repositories, fixtures, fixtureAccount(config, clock.now()));
  // Operator reviewer accounts (#291): they only need their store to exist, so this runs whatever
  // SEED_DEMO_SALES says and in any APP_ENV. Without it, no credential could verify receipts of a
  // real-money store outside the demo seed; the demo reviewer stays bound to `demo`.
  if (config.operatorReviewers.length > 0) {
    await new ProvisionReviewers({
      merchants: persistence.repositories.merchants,
      stores: persistence.directory,
      passwords,
      ids: runtime.ids,
      clock,
      logger,
    }).execute({ reviewers: config.operatorReviewers, password: config.operatorReviewerPassword });
  }
  // Operator seller accounts (#332): the fixture stores exist now, so the configured team
  // accounts can own them. This is what lets the team load `katia`'s real catalog from the
  // seller login; without it the fixture store has no owner and no account can manage it.
  // Idempotent, and it never steals a store another merchant already owns.
  if (config.operatorSellers.length > 0) {
    await new ProvisionSellers({
      merchants: persistence.repositories.merchants,
      stores: persistence.repositories.stores,
      passwords,
      ids: runtime.ids,
      clock,
      logger,
    }).execute({ sellers: config.operatorSellers, password: config.operatorSellerPassword });
  }
  // Only the allowed stores may be recorded live (#31): fix any record from before the policy.
  // HACKATHON(#31): remove after Hackatón México 2026
  await payments.enforceLivePayments.execute();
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
  const demo = await seedDemoSales({ repos: persistence.repositories, passwords, clock });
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

async function seedFixtureStores(
  repos: Persistence['repositories'],
  fixtures: readonly StoreProfile[],
  accountOf: (fixture: StoreProfile) => PaymentAccount | null,
): Promise<void> {
  for (const fixture of fixtures) {
    const account = accountOf(fixture);
    const existing = await repos.stores.findById(fixture.id);
    // A durable database may hold the mode or account from an earlier boot (the real store used
    // to be the `demo` one; the key id may have been added since): keep the store and its
    // catalog, but bring its payment mode and account up to date with the deployment.
    if (existing) {
      if (existing.paymentMode === fixture.paymentMode && sameAccount(existing.paymentAccount, account)) {
        continue;
      }
      await repos.stores.save(
        Store.restore({
          ...existing.toSnapshot(),
          paymentMode: fixture.paymentMode,
          paymentAccount: account,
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
        paymentAccount: account,
      }),
    );
  }
}

/**
 * The real demonstration store's pey account is the deployment's (`PEY_API_KEY`,
 * `PEY_WEBHOOK_SECRET`, optional `PEY_API_KEY_ID`). `katia` is a fixture, never a merchant
 * tenant, so its account is rebuilt from the environment on every boot; merchants' accounts live
 * only in their store records. Every other fixture has none.
 */
function fixtureAccount(config: AppConfig, now: Date): (fixture: StoreProfile) => PaymentAccount | null {
  return (fixture) => {
    if (fixture.id !== KATIA_STORE.id || fixture.paymentMode !== 'live' || config.pey === null) return null;
    const account = paymentAccount({
      provider: 'pey',
      apiKeyId: config.pey.apiKeyId,
      secretRef: defaultSecretRef(KATIA_STORE.id),
      connectedAt: now,
    });
    return account.ok ? account.value : null;
  };
}

function sameAccount(a: PaymentAccount | null, b: PaymentAccount | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.provider === b.provider &&
    a.apiKeyId === b.apiKeyId &&
    a.bankAccountId === b.bankAccountId &&
    a.secretRef === b.secretRef
  );
}
