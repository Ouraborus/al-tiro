import { paymentRequestId, sessionId, type PaymentRequestId, type SessionId } from '@al-tiro/domain';
import { Router } from 'express';
import * as z from 'zod/mini';
import { body, sendError } from './http-support.js';

/**
 * Why the demo bank refused to settle; the route answers a 409 for it, never a 500 (#295).
 * `not-simulated` (#397) is the invariant that matters: a checkout created as real can never be
 * marked paid from the development route, no matter which id a caller crafts.
 */
export type SimulatePaymentRefusal = 'unknown-request' | 'already-settled' | 'not-simulated';

/** The settlement answer, or the demo bank's typed refusal. */
export type SimulatedPayment = { readonly status: string } | { readonly refused: SimulatePaymentRefusal };

export type SimulatePayment = (
  id: PaymentRequestId,
  outcome: 'paid' | 'expired' | 'failed',
) => Promise<SimulatedPayment | null>;

/** Same, addressed by shopping session: settles the session's latest checkout (the PWA demo). */
export type SimulateSessionPayment = (
  id: SessionId,
  outcome: 'paid' | 'expired' | 'failed',
) => Promise<SimulatedPayment | null>;

const SettleRequest = z.object({ outcome: z.enum(['paid', 'expired', 'failed']) });

/**
 * Developer messages for a refused settle. There is no `payment-not-pending` code in the contract,
 * so both refusals use the closest existing conflict code (`checkout-in-progress`, 409) and say
 * what happened here (#295).
 */
const REFUSAL_MESSAGES: Record<SimulatePaymentRefusal, string> = {
  'unknown-request':
    'The demo bank does not know this payment request: it was created before the process restarted',
  'already-settled': 'The payment request is already settled with another outcome',
  'not-simulated': 'Only a checkout created as simulated can be settled by the demo bank',
};

/**
 * Plays the shopper's bank in the demo: it answers a checkout **created as simulated**, and nothing
 * else (#397). The router IS mounted in every deployment on purpose (a demo store always simulates;
 * a live store always charges real CoDi and can never create a simulated checkout), so its guard is
 * the checkout's immutable `simulated` flag, not the adapter mode. A real checkout can never be
 * marked paid here. Not part of the public contract.
 *
 * HACKATHON(#31): remove after Hackatón México 2026 (judges' no-money demo of the real flow).
 */
export function devRoutes(simulate: SimulatePayment, simulateSession?: SimulateSessionPayment): Router {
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
    if ('refused' in result) return sendError(res, 'checkout-in-progress', REFUSAL_MESSAGES[result.refused]);
    res.json(result);
  });

  if (simulateSession) {
    router.post('/v1/dev/sessions/:sessionId/checkout/settle', async (req, res) => {
      const input = body(SettleRequest, req, res);
      if (!input) return;
      let id: SessionId;
      try {
        id = sessionId(String(req.params['sessionId']));
      } catch {
        return sendError(res, 'not-found');
      }
      const result = await simulateSession(id, input.outcome);
      if (!result) return sendError(res, 'checkout-not-found', 'No payment request for this session');
      if ('refused' in result) {
        return sendError(res, 'checkout-in-progress', REFUSAL_MESSAGES[result.refused]);
      }
      res.json(result);
    });
  }
  return router;
}
