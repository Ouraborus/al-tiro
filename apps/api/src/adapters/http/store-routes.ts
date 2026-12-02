import { CreateStoreRequest, ENDPOINTS, type ErrorCode } from '@al-tiro/contracts';
import { Router } from 'express';
import type {
  RegisterStore,
  RegisterStoreError,
} from '../../application/use-cases/merchant/register-store.js';
import { body, route, sendError } from './http-support.js';

const ERROR_CODES: Record<RegisterStoreError, ErrorCode> = {
  'invalid-name': 'validation-failed',
  'invalid-branch': 'validation-failed',
  'invalid-entry-code': 'invalid-entry-code',
  'entry-code-taken': 'entry-code-taken',
  'store-not-found': 'store-not-found',
};

export interface StoreRoutesDependencies {
  readonly registerStore: RegisterStore;
}

/**
 * Merchant onboarding. Open in this version because the hackathon demo has no merchant accounts
 * yet: every store created here collects with the simulated provider, so nothing real can be
 * charged from it. Authentication arrives with merchant accounts (#33).
 */
export function storeRoutes(deps: StoreRoutesDependencies): Router {
  const router = Router();

  router.post(route(ENDPOINTS.createStore), async (req, res) => {
    const input = body(CreateStoreRequest, req, res);
    if (!input) return;

    const result = await deps.registerStore.execute({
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
    });
  });

  return router;
}
