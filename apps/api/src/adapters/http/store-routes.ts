import { CreateStoreRequest, ENDPOINTS, type ErrorCode } from '@al-tiro/contracts';
import { Router } from 'express';
import type { LivePaymentsPolicy } from '../../application/ports/live-payments-policy.js';
import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type {
  RegisterStore,
  RegisterStoreError,
} from '../../application/use-cases/merchant/register-store.js';
import { body, merchantIdentity, route, sendError } from './http-support.js';

const ERROR_CODES: Record<RegisterStoreError, ErrorCode> = {
  'invalid-name': 'validation-failed',
  'invalid-branch': 'validation-failed',
  'invalid-entry-code': 'invalid-entry-code',
  'entry-code-taken': 'entry-code-taken',
  'store-not-found': 'store-not-found',
};

export interface StoreRoutesDependencies {
  readonly registerStore: RegisterStore;
  readonly merchantAuth: MerchantAuthenticator;
  /** Whether the new store may use its merchant's own pey account (#31). */
  readonly livePayments: LivePaymentsPolicy;
}

/**
 * Store registration at `/alta`. Requires a merchant session: the new store is stamped with the
 * signed-in merchant and only that merchant can read or manage it later. It always starts in
 * `demo` mode, so nothing can be charged until the merchant connects an active CoDi account.
 */
export function storeRoutes(deps: StoreRoutesDependencies): Router {
  const router = Router();

  router.post(route(ENDPOINTS.createStore), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.merchantAuth);
    if (!merchant) return;
    const input = body(CreateStoreRequest, req, res);
    if (!input) return;

    const result = await deps.registerStore.execute({
      merchantId: merchant.id,
      name: input.name,
      branch: input.branch ?? null,
      ...(input.entryCode ? { entryCode: input.entryCode } : {}),
      ...(input.copyCatalogFrom ? { copyCatalogFrom: input.copyCatalogFrom } : {}),
    });
    if (!result.ok) return sendError(res, ERROR_CODES[result.error], 'Could not register the store');

    const { store, copiedProducts } = result.value;
    res.set('cache-control', 'no-store').json({
      id: store.id,
      name: store.name,
      branch: store.branch,
      entryCode: store.entryCode,
      paymentMode: store.paymentMode,
      entryPath: `/s/${store.entryCode}`,
      copiedProducts,
      // HACKATHON(#31): remove after Hackatón México 2026
      livePaymentsAllowed: deps.livePayments.allowsLive(store.id),
    });
  });

  return router;
}
