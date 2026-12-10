import { BuyerPurchasesQuery, ENDPOINTS, type BuyerPurchasesDto } from '@al-tiro/contracts';
import { checkoutId, type CheckoutId, type Merchant } from '@al-tiro/domain';
import { Router, type Request, type Response } from 'express';
import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type { ListBuyerPurchases } from '../../application/use-cases/shopping/list-buyer-purchases.js';
import type { ReadBuyerPurchase } from '../../application/use-cases/shopping/read-buyer-purchase.js';
import { buyerPurchaseDetailToDto, buyerPurchaseToDto } from './dto-mappers.js';
import { merchantIdentity, query, route, sendError } from './http-support.js';

export interface BuyerRoutesDependencies {
  /** The one account session transport (cookie or bearer) every role signs in with. */
  readonly accounts: MerchantAuthenticator;
  readonly listPurchases: ListBuyerPurchases;
  readonly readPurchase: ReadBuyerPurchase;
}

/**
 * A signed-in **buyer**: a shopper reading their own purchase history (#342). A seller, reviewer or
 * admin session answers `403 forbidden` instead of reading a history that is not theirs. The role
 * is re-read from the stored account on every request, never trusted from a header or the PWA.
 *
 * The helper lives here (not in `http-support.ts`) because `buyer` is the only role-specific
 * surface this issue adds; it composes the same `merchantIdentity` as the other roles, including
 * the CSRF rule for cookie-sourced mutations.
 */
async function buyerIdentity(
  req: Request,
  res: Response,
  auth: MerchantAuthenticator,
): Promise<Merchant | null> {
  const account = await merchantIdentity(req, res, auth);
  if (!account) return null;
  if (account.role !== 'buyer') {
    sendError(res, 'forbidden', 'This action requires a buyer account');
    return null;
  }
  return account;
}

/**
 * The signed-in shopper's purchase history: their paid purchases, newest first (#342). Paid
 * purchases live in the database and stay after the shopping session and its cart are swept, so
 * the open cart stays a device concern and the history survives retention.
 */
export function buyerRoutes(deps: BuyerRoutesDependencies): Router {
  const router = Router();

  router.get(route(ENDPOINTS.listBuyerPurchases), async (req, res) => {
    const buyer = await buyerIdentity(req, res, deps.accounts);
    if (!buyer) return;
    const filters = query(BuyerPurchasesQuery, req, res);
    if (!filters) return;
    const result = await deps.listPurchases.execute(
      buyer.id,
      filters.before === undefined ? undefined : new Date(filters.before),
    );
    if (!result.ok) return sendError(res, result.error);
    const page: BuyerPurchasesDto = {
      purchases: result.value.purchases.map(buyerPurchaseToDto),
      nextCursor: result.value.nextCursor,
    };
    res.json(page);
  });

  router.get(route(ENDPOINTS.getBuyerPurchase), async (req, res) => {
    const buyer = await buyerIdentity(req, res, deps.accounts);
    if (!buyer) return;
    let id: CheckoutId;
    try {
      id = checkoutId(String(req.params['checkoutId']));
    } catch {
      // A malformed id is answered exactly like someone else's purchase: no existence leak.
      return sendError(res, 'not-found', 'Purchase not found for this buyer');
    }
    const result = await deps.readPurchase.execute(buyer.id, id);
    if (!result.ok) return sendError(res, result.error, 'Purchase not found for this buyer');
    res.json(buyerPurchaseDetailToDto(result.value));
  });

  return router;
}
