import { ENDPOINTS } from '@al-tiro/contracts';
import { Router } from 'express';
import type { LivePaymentsPolicy } from '../../../application/ports/live-payments-policy.js';
import type { MerchantAuthenticator } from '../../../application/ports/merchant-authenticator.js';
import type { ListMerchantStores } from '../../../application/use-cases/merchant/list-merchant-stores.js';
import { merchantStoreToDto } from '../dto-mappers.js';
import { sellerIdentity, route } from '../http-support.js';

export interface MerchantStoresRouterDependencies {
  readonly auth: MerchantAuthenticator;
  readonly listMerchantStores: ListMerchantStores;
  /**
   * Which stores may use their merchant's own pey account, so the screen says "demo mode" (#31).
   * HACKATHON(#31): remove after Hackatón México 2026
   */
  readonly livePayments: LivePaymentsPolicy;
}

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

  return router;
}
