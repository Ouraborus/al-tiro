import { paymentRequestId, type PaymentRequestId } from '@al-tiro/domain';
import { Router } from 'express';
import * as z from 'zod/mini';
import { body, sendError } from './http-support.js';

export type SimulatePayment = (
  id: PaymentRequestId,
  outcome: 'paid' | 'expired' | 'failed',
) => Promise<{ status: string } | null>;

const SettleRequest = z.object({ outcome: z.enum(['paid', 'expired', 'failed']) });

/**
 * Development only (`ADAPTERS=fake`): plays the shopper's bank so the PWA can be demoed before
 * pey credentials exist. Never mounted with real payment adapters. Not part of the public contract.
 */
export function devRoutes(simulate: SimulatePayment): Router {
  const router = Router();
  router.post('/v1/dev/payments/:paymentRequestId/settle', async (req, res) => {
    const input = body(SettleRequest, req, res);
    if (!input) return;
    let id: PaymentRequestId;
    try {
      id = paymentRequestId(String(req.params['paymentRequestId']));
    } catch {
      return sendError(res, 'not-found');
    }
    const result = await simulate(id, input.outcome);
    if (!result) return sendError(res, 'not-found', 'Unknown payment request');
    res.json(result);
  });
  return router;
}
