import { ENDPOINTS } from '@al-tiro/contracts';
import { storeId, type StoreId } from '@al-tiro/domain';
import express, { Router, type Request, type Response } from 'express';
import type { HandleProviderWebhook } from '../../application/use-cases/payments/handle-provider-webhook.js';
import { route, sendError } from './http-support.js';

/**
 * The provider's webhooks. Must receive the raw body (signatures are computed over exact bytes),
 * so they are mounted before the JSON body parser.
 */
export function webhookRoutes(deps: { handleWebhook: HandleProviderWebhook }): Router {
  const router = Router();
  const rawBody = express.raw({ type: '*/*', limit: '64kb' });

  const deliver = async (store: StoreId | null, req: Request, res: Response) => {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const headers = Object.fromEntries(
      Object.entries(req.headers).map(([key, value]) => [
        key,
        Array.isArray(value) ? value.join(',') : value,
      ]),
    );

    const result = await deps.handleWebhook.execute(store, { headers, body: raw });
    if (result.status === 'rejected') return sendError(res, result.reason);
    res.status(204).end();
  };

  // One URL for every merchant: the store comes from the provider account in the payload.
  router.post(route(ENDPOINTS.paymentWebhook), rawBody, (req, res) => deliver(null, req, res));

  // The per-store URL the first merchants configured; still served while they migrate.
  router.post(route(ENDPOINTS.peyWebhook), rawBody, async (req, res) => {
    let store: StoreId;
    try {
      store = storeId(String(req.params['storeId']));
    } catch {
      return sendError(res, 'store-not-connected');
    }
    return deliver(store, req, res);
  });

  return router;
}
