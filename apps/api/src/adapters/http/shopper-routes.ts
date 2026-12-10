import {
  CreateCheckoutRequest,
  ENDPOINTS,
  ScanItemRequest,
  StartSessionRequest,
  UpdateQuantityRequest,
  type DemoStoreDto,
} from '@al-tiro/contracts';
import type { DomainEvent, MerchantId } from '@al-tiro/domain';
import { Router } from 'express';
import type { EventSubscriber } from '../../application/ports/event-subscriber.js';
import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type { AuthThrottle } from '../../application/services/auth-throttle.js';
import type { CreateCheckout } from '../../application/use-cases/shopping/create-checkout.js';
import type { ShopperCart } from '../../application/use-cases/shopping/shopper-cart.js';
import type { StartSession } from '../../application/use-cases/shopping/start-session.js';
import type { ShopperReceipt } from '../../application/use-cases/receipts/shopper-receipt.js';
import { cartToDto, checkoutToDto, receiptToDto, sessionToDto } from './dto-mappers.js';
import {
  body,
  enforceMerchantCsrf,
  merchantCredential,
  route,
  sendError,
  sendRateLimited,
  sessionParam,
} from './http-support.js';
import type { SseClients } from './sse-clients.js';

export interface ShopperRoutesDependencies {
  readonly startSession: StartSession;
  /** Optional: a buyer's account session ties the visit to the person who started it. */
  readonly accounts: MerchantAuthenticator;
  /** Per-client-IP limits for the anonymous, row-writing session start (#182). */
  readonly throttle: AuthThrottle;
  readonly cart: ShopperCart;
  readonly createCheckout: CreateCheckout;
  readonly receipts: ShopperReceipt;
  readonly events: EventSubscriber;
  /**
   * The demonstration stores seeded at boot, in the order the landing page shows them. Fixed at
   * startup and never read from the store repository: a merchant's store must not be listed.
   */
  readonly demoStores: readonly DemoStoreDto[];
  /** Heartbeat interval for Server-Sent Events, in milliseconds. */
  readonly sseHeartbeatMs?: number;
  /**
   * Every open checkout stream registers its close here, so a shutdown can end the streams and
   * let `server.close` finish (#178).
   */
  readonly sseClients: SseClients;
}

export function shopperRoutes(deps: ShopperRoutesDependencies): Router {
  const router = Router();

  router.get(route(ENDPOINTS.listDemoStores), (_req, res) => {
    res.set('cache-control', 'no-store').json({ stores: deps.demoStores });
  });

  router.post(route(ENDPOINTS.startSession), async (req, res) => {
    const input = body(StartSessionRequest, req, res);
    if (!input) return;
    // One session = one session row plus its cart. The endpoint is anonymous, so the client IP is
    // the only identity available; a real shopper starts one session per visit (#182).
    const decision = await deps.throttle.checkShopperSession(req.ip ?? null);
    if (!decision.allowed) return sendRateLimited(res, decision.retryAfterSeconds);

    // The buyer signs in once, at `/entrar`; the visit keeps their account id (ADR-0020). A
    // request without a session still works for API clients, and a stale credential is refused
    // instead of silently starting an anonymous visit the PWA thinks is signed in.
    const credential = merchantCredential(req);
    let buyerAccountId: MerchantId | undefined;
    if (credential) {
      if (!enforceMerchantCsrf(req, res, credential.source)) return;
      const account = await deps.accounts.authenticate(credential.token);
      if (!account) return sendError(res, 'unauthorized', 'Missing, invalid or expired account session');
      if (account.role !== 'buyer') {
        return sendError(res, 'forbidden', 'Only a buyer account can start a visit');
      }
      buyerAccountId = account.id;
    }
    const result = await deps.startSession.execute(input.storeCode, buyerAccountId);
    if (!result.ok) return sendError(res, result.error);
    // Counted after creation: a bad store code writes nothing and should not spend the budget.
    await deps.throttle.countShopperSession(req.ip ?? null);
    res.status(201).json(sessionToDto(result.value));
  });

  router.get(route(ENDPOINTS.getCart), async (req, res) => {
    const id = sessionParam(req, res);
    if (!id) return;
    const result = await deps.cart.get(id);
    if (!result.ok) return sendError(res, result.error);
    res.json(cartToDto(result.value.cart, result.value.basket));
  });

  router.post(route(ENDPOINTS.scanItem), async (req, res) => {
    const id = sessionParam(req, res);
    const input = id && body(ScanItemRequest, req, res);
    if (!id || !input) return;
    const result = await deps.cart.scan(id, input.barcode, input.scanId);
    if (!result.ok) return sendError(res, result.error);
    res.json(cartToDto(result.value.cart, result.value.basket));
  });

  router.patch(route(ENDPOINTS.updateQuantity), async (req, res) => {
    const id = sessionParam(req, res);
    const input = id && body(UpdateQuantityRequest, req, res);
    if (!id || !input) return;
    const result = await deps.cart.setQuantity(id, String(req.params['lineKey']), input.quantity);
    if (!result.ok) return sendError(res, result.error);
    res.json(cartToDto(result.value.cart, result.value.basket));
  });

  router.delete(route(ENDPOINTS.removeItem), async (req, res) => {
    const id = sessionParam(req, res);
    if (!id) return;
    const result = await deps.cart.remove(id, String(req.params['lineKey']));
    if (!result.ok) return sendError(res, result.error);
    res.json(cartToDto(result.value.cart, result.value.basket));
  });

  router.post(route(ENDPOINTS.createCheckout), async (req, res) => {
    const id = sessionParam(req, res);
    const input = id && body(CreateCheckoutRequest, req, res);
    if (!id || !input) return;
    const result = await deps.createCheckout.execute(id, input.channel);
    if (!result.ok) return sendError(res, result.error);
    res.status(201).json(checkoutToDto(result.value, null));
  });

  router.get(route(ENDPOINTS.getCheckout), async (req, res) => {
    const id = sessionParam(req, res);
    if (!id) return;
    const result = await deps.receipts.checkout(id);
    if (!result.ok) return sendError(res, result.error);
    res.json(checkoutToDto(result.value.checkout, result.value.receipt));
  });

  router.get(route(ENDPOINTS.getReceipt), async (req, res) => {
    const id = sessionParam(req, res);
    if (!id) return;
    const result = await deps.receipts.receipt(id);
    if (!result.ok) return sendError(res, result.error);
    res.json(receiptToDto(result.value.receipt, result.value.checkout));
  });

  router.get(route(ENDPOINTS.getReceiptQr), async (req, res) => {
    const id = sessionParam(req, res);
    if (!id) return;
    const result = await deps.receipts.qr(id);
    if (!result.ok) return sendError(res, result.error);
    res
      .set('cache-control', 'no-store')
      .json({ token: result.value.token, refreshAt: result.value.refreshAt.toISOString() });
  });

  /** Live checkout updates until the payment is settled (paid with receipt, expired or failed). */
  router.get(route(ENDPOINTS.checkoutEvents), async (req, res) => {
    const id = sessionParam(req, res);
    if (!id) return;
    const first = await deps.receipts.checkout(id);
    if (!first.ok) return sendError(res, first.error);
    const checkoutId = first.value.checkout.id;

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });

    let closed = false;
    const settled = (s: typeof first.value) =>
      (s.checkout.status === 'paid' && s.receipt !== null) ||
      s.checkout.status === 'expired' ||
      s.checkout.status === 'failed';
    const send = (s: typeof first.value) => {
      res.write(
        `event: checkout.updated\ndata: ${JSON.stringify({ type: 'checkout.updated', checkout: checkoutToDto(s.checkout, s.receipt) })}\n\n`,
      );
      if (settled(s)) close();
    };
    const relevant = (event: DomainEvent) => 'checkoutId' in event && event.checkoutId === checkoutId;

    const unsubscribe = deps.events.subscribe((event) => {
      if (closed || !relevant(event)) return;
      void deps.receipts.checkout(id).then((current) => {
        if (!closed && current.ok) send(current.value);
      });
    });
    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), deps.sseHeartbeatMs ?? 15_000);
    heartbeat.unref();
    function close(): void {
      if (closed) return;
      closed = true;
      unsubscribe();
      clearInterval(heartbeat);
      res.end();
      unregister();
    }
    // The registry ends this stream on shutdown; the request's own close event covers the client
    // leaving first. Both paths run `close` once.
    const unregister = deps.sseClients.add(close);
    req.on('close', close);

    send(first.value);
  });

  return router;
}
