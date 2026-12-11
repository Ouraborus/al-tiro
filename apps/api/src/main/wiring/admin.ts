import type { Router } from 'express';
import { adminRoutes } from '../../adapters/http/admin-routes.js';
import { ReadPlatformAccounts } from '../../application/use-cases/admin/read-platform-accounts.js';
import { ReadPlatformOverview } from '../../application/use-cases/admin/read-platform-overview.js';
import { ArchiveStore } from '../../application/use-cases/merchant/manage-store.js';
import { DEMO_ACCOUNTS } from '../seed/demo-sales.js';
import type { Auth } from './auth.js';
import type { Payments } from './payments.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';

export interface AdminRouterDeps {
  readonly runtime: Runtime;
  readonly persistence: Persistence;
  readonly auth: Auth;
  /** The secret store, so archiving deletes a store's pey credentials (#385). */
  readonly payments: Payments;
}

/** The admin API: the overview over every tenant (ADR-0020) and archiving a store for support (#385). */
export function adminRouter({ runtime, persistence, auth, payments }: AdminRouterDeps): Router {
  const repos = persistence.repositories;
  return adminRoutes({
    auth: auth.merchantAuth,
    overview: new ReadPlatformOverview({
      stores: repos.stores,
      merchants: repos.merchants,
      metrics: repos.metrics,
      clock: runtime.clock,
      // The fictional demo accounts are the only contacts shown unmasked (#300, ADR-0021).
      demoAccountIds: DEMO_ACCOUNTS.map((account) => account.id),
    }),
    // The account directory asks the admin's support questions (#344): who works where.
    accounts: new ReadPlatformAccounts({
      merchants: repos.merchants,
      stores: repos.stores,
      reviewerAssignments: repos.reviewerAssignments,
      // The admin password is public for the judges (#359): real contacts are masked here too.
      demoAccountIds: DEMO_ACCOUNTS.map((account) => account.id),
    }),
    clock: runtime.clock,
    archiveStore: new ArchiveStore({
      stores: repos.stores,
      secrets: payments.secrets,
      clock: runtime.clock,
      logger: runtime.logger,
    }),
  });
}
