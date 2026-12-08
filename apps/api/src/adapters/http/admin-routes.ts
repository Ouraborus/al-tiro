import { AdminOverviewQuery, ENDPOINTS } from '@al-tiro/contracts';
import { Router } from 'express';
import type { Clock } from '../../application/ports/clock.js';
import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type { ReadPlatformOverview } from '../../application/use-cases/admin/read-platform-overview.js';
import { adminIdentity, query, route, sendError } from './http-support.js';
import { adminOverviewToDto } from './dto-mappers.js';

export interface AdminRoutesDependencies {
  /** The unified account authenticator; `adminIdentity` checks the stored role. */
  readonly auth: MerchantAuthenticator;
  readonly overview: ReadPlatformOverview;
  readonly clock: Clock;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WINDOW_DAYS = 30;

/**
 * The admin surface (ADR-0020): read-only, platform wide. Every route goes through
 * `adminIdentity`, which loads the account and rejects any role but `admin` with `403`, so a
 * buyer or a seller session cannot reach another tenant's numbers.
 */
export function adminRoutes(deps: AdminRoutesDependencies): Router {
  const router = Router();

  router.get(route(ENDPOINTS.adminOverview), async (req, res) => {
    const admin = await adminIdentity(req, res, deps.auth);
    if (!admin) return;
    const input = query(AdminOverviewQuery, req, res);
    if (!input) return;

    const now = deps.clock.now();
    const to = input.to === undefined ? now : new Date(input.to);
    const from =
      input.from === undefined ? new Date(to.getTime() - DEFAULT_WINDOW_DAYS * DAY_MS) : new Date(input.from);
    const result = await deps.overview.execute({ from, to });
    if (!result.ok) return sendError(res, result.error, 'The overview window is not valid');
    res.set('cache-control', 'no-store').json(adminOverviewToDto(result.value));
  });

  return router;
}
