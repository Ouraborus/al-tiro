import { ArchiveStoreRequest, ENDPOINTS, UpdateStoreRequest, type ErrorCode } from '@al-tiro/contracts';
import { Router } from 'express';
import type { LivePaymentsPolicy } from '../../../application/ports/live-payments-policy.js';
import type { MerchantAuthenticator } from '../../../application/ports/merchant-authenticator.js';
import type { ListMerchantStores } from '../../../application/use-cases/merchant/list-merchant-stores.js';
import type {
  ArchiveStore,
  ArchiveStoreError,
  RenameStore,
  RenameStoreError,
} from '../../../application/use-cases/merchant/manage-store.js';
import { merchantStoreToDto } from '../dto-mappers.js';
import { body, route, sellerIdentity, sendError, storeParam } from '../http-support.js';

export interface MerchantStoresRouterDependencies {
  readonly auth: MerchantAuthenticator;
  readonly listMerchantStores: ListMerchantStores;
  /**
   * Which stores may use their merchant's own pey account, so the screen says "demo mode" (#31).
   * HACKATHON(#31): remove after Hackatón México 2026
   */
  readonly livePayments: LivePaymentsPolicy;
  /** The owner renames a store (#385). */
  readonly renameStore: RenameStore;
  /** The owner archives a store (#385). */
  readonly archiveStore: ArchiveStore;
}

// An invalid name or branch is a validation problem: the schema already caught the lengths.
const RENAME_ERRORS: Record<RenameStoreError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'store-archived': 'store-not-found',
  'invalid-name': 'validation-failed',
  'invalid-branch': 'validation-failed',
};

const ARCHIVE_ERRORS: Record<ArchiveStoreError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'invalid-reason': 'validation-failed',
  'internal-error': 'internal-error',
};

/** The stores the signed-in merchant owns (`GET /v1/merchant/stores`). */
export function merchantStoresRouter(deps: MerchantStoresRouterDependencies): Router {
  const router = Router();

  router.get(route(ENDPOINTS.merchantStores), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
    if (!merchant) return;
    const listed = await deps.listMerchantStores.execute({ merchantId: merchant.id });
    res.set('cache-control', 'no-store').json({
      stores: listed.stores.map((store) => merchantStoreToDto(store, deps.livePayments.allowsLive(store.id))),
      // `null` in production: `/alta` creates the store with no catalog copy instead of guessing
      // an entry code (#296).
      catalogTemplate: listed.catalogTemplate === null ? null : { entryCode: listed.catalogTemplate },
    });
  });

  router.patch(route(ENDPOINTS.updateStore), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const input = body(UpdateStoreRequest, req, res);
    if (!input) return;
    const result = await deps.renameStore.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
      name: input.name,
      branch: input.branch,
    });
    if (!result.ok) return sendError(res, RENAME_ERRORS[result.error], 'Could not rename the store');
    res
      .set('cache-control', 'no-store')
      .json(merchantStoreToDto(result.value, deps.livePayments.allowsLive(result.value.id)));
  });

  router.post(route(ENDPOINTS.archiveStore), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const input = body(ArchiveStoreRequest, req, res);
    if (!input) return;
    const result = await deps.archiveStore.execute({
      by: { kind: 'merchant', merchantId: merchant.id },
      storeId: storeIdValue,
      reason: input.reason ?? null,
    });
    if (!result.ok) return sendError(res, ARCHIVE_ERRORS[result.error], 'Could not archive the store');
    res.set('cache-control', 'no-store').json(archivedStoreDto(result.value));
  });

  return router;
}

/** Which store left and since when; `archive` is always set after a successful archive. */
export const archivedStoreDto = (store: {
  readonly id: string;
  readonly archive: { readonly at: Date } | null;
}) => ({
  id: store.id,
  archivedAt: (store.archive?.at ?? new Date(0)).toISOString(),
});
