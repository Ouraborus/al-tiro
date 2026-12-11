import {
  AdminArchiveStoreRequest,
  AdminOverviewQuery,
  ENDPOINTS,
  type AdminAccountsDto,
  type ErrorCode,
} from '@al-tiro/contracts';
import { Router } from 'express';
import type { Clock } from '../../application/ports/clock.js';
import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type {
  PlatformAccounts,
  ReadPlatformAccounts,
} from '../../application/use-cases/admin/read-platform-accounts.js';
import type { ReadPlatformOverview } from '../../application/use-cases/admin/read-platform-overview.js';
import type { ArchiveStore, ArchiveStoreError } from '../../application/use-cases/merchant/manage-store.js';
import { archivedStoreDto } from './merchant/stores.js';
import { adminIdentity, body, query, route, sendError, storeParam } from './http-support.js';
import { adminOverviewToDto } from './dto-mappers.js';

export interface AdminRoutesDependencies {
  /** The unified account authenticator; `adminIdentity` checks the stored role. */
  readonly auth: MerchantAuthenticator;
  readonly overview: ReadPlatformOverview;
  /** The read-only account directory behind the overview (#344). */
  readonly accounts: ReadPlatformAccounts;
  readonly clock: Clock;
  /** The admin's one write: archiving a store for support, with a reason (#385). */
  readonly archiveStore: ArchiveStore;
}

const ARCHIVE_ERRORS: Record<ArchiveStoreError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'invalid-reason': 'validation-failed',
  'internal-error': 'internal-error',
};

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WINDOW_DAYS = 30;

/**
 * The admin surface (ADR-0020): platform wide, read-only except archiving a store for support (#385). Every route goes through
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

  router.get(route(ENDPOINTS.adminAccounts), async (req, res) => {
    const admin = await adminIdentity(req, res, deps.auth);
    if (!admin) return;
    // Same read-only contract as the overview: never cached, and no account is mutated.
    res.set('cache-control', 'no-store').json(adminAccountsToDto(await deps.accounts.execute()));
  });

  router.post(route(ENDPOINTS.adminArchiveStore), async (req, res) => {
    const admin = await adminIdentity(req, res, deps.auth);
    if (!admin) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const input = body(AdminArchiveStoreRequest, req, res);
    if (!input) return;
    const result = await deps.archiveStore.execute({
      by: { kind: 'admin', accountId: admin.id },
      storeId: storeIdValue,
      reason: input.reason,
    });
    if (!result.ok) return sendError(res, ARCHIVE_ERRORS[result.error], 'Could not archive the store');
    res.set('cache-control', 'no-store').json(archivedStoreDto(result.value));
  });

  return router;
}

/**
 * The account directory as the public DTO (#344). It maps identity and assignment only: the
 * account snapshot's password hash never reaches this function, and a store's payment account
 * (key ids, secret references) is never selected, only its suspended flag and payment mode.
 */
const adminAccountsToDto = (accounts: PlatformAccounts): AdminAccountsDto => ({
  sellers: accounts.sellers.map((seller) => ({
    id: seller.id,
    name: seller.name,
    email: seller.email,
    createdAt: seller.createdAt.toISOString(),
    stores: seller.stores.map((store) => ({
      id: store.id,
      name: store.name,
      entryCode: store.entryCode,
      suspended: store.isSuspended,
      paymentMode: store.paymentMode,
    })),
  })),
  reviewers: accounts.reviewers.map((reviewer) => ({
    id: reviewer.id,
    name: reviewer.name,
    email: reviewer.email,
    employerId: reviewer.employerId,
    disabled: reviewer.disabled,
    stores: reviewer.stores.map((store) => ({ id: store.id, name: store.name })),
  })),
  buyers: accounts.buyers,
});
