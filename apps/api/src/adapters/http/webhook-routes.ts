import { ENDPOINTS } from '@al-tiro/contracts';
import { storeId, type StoreId } from '@al-tiro/domain';
import express, { Router } from 'express';
import type { HandlePaymentWebhook } from '../../application/use-cases/payments/handle-payment-webhook.js';
import { route, sendError } from './http-support.js';

/**
 * The provider's webhook. Must receive the raw body (signatures are computed over exact bytes),
 * so it is mounted before the JSON body parser.
 */
export function webhookRoutes(deps: { handleWebhook: HandlePaymentWebhook }): Router {
  const router = Router();

  router.post(route(ENDPOINTS.peyWebhook), express.raw({ type: '*/*', limit: '64kb' }), async (req, res) => {
    let store: StoreId;
    try {
      store = storeId(String(req.params['storeId']));
    } catch {
      return sendError(res, 'store-not-connected');
    }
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
  });

  return router;
}
