import type { Router } from 'express';
import { adminRoutes } from '../../adapters/http/admin-routes.js';
import { ReadPlatformOverview } from '../../application/use-cases/admin/read-platform-overview.js';
import type { Auth } from './auth.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';

export interface AdminRouterDeps {
  readonly runtime: Runtime;
  readonly persistence: Persistence;
  readonly auth: Auth;
}

/** The admin API: one read-only overview over every tenant (ADR-0020). */
export function adminRouter({ runtime, persistence, auth }: AdminRouterDeps): Router {
  const repos = persistence.repositories;
  return adminRoutes({
    auth: auth.merchantAuth,
    overview: new ReadPlatformOverview({
      stores: repos.stores,
      merchants: repos.merchants,
      metrics: repos.metrics,
      clock: runtime.clock,
    }),
    clock: runtime.clock,
  });
}
