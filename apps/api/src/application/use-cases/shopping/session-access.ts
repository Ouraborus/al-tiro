import { err, ok, type Cart, type Clock, type SessionId, type ShoppingSession } from '@al-tiro/domain';
import type { StoreDirectory, StoreProfile } from '../../ports/store-directory.js';
import type { Repositories } from '../../ports/repositories/index.js';
import type { AppResult } from '../app-result.js';

export interface ShopperContext {
  readonly session: ShoppingSession;
  readonly store: StoreProfile;
  readonly cart: Cart;
}

/**
 * Loads everything a shopper request needs and enforces session rules. The session id is the
 * shopper's credential: unknown ids are `session-not-found`, never a hint that it exists.
 */
export async function loadShopperContext(
  deps: { repos: Repositories; stores: StoreDirectory; clock: Clock },
  sessionId: SessionId,
  options: { requireActive: boolean } = { requireActive: true },
): Promise<AppResult<ShopperContext>> {
  const session = await deps.repos.sessions.findById(sessionId);
  if (!session) return err('session-not-found');
  if (options.requireActive) {
    // A completed visit is paid, not dead: its receipt is still readable with this same session
    // id, so it answers its own code instead of `session-expired` (#292). The client keeps the
    // visit and shows the receipt instead of wiping it.
    if (session.status === 'completed') return err('visit-completed');
    if (!session.isActiveAt(deps.clock.now())) return err('session-expired');
  }

  const [store, cart] = await Promise.all([
    deps.stores.findById(session.storeId),
    deps.repos.carts.findBySessionId(session.id),
  ]);
  if (!store || !cart) return err('session-not-found');
  return ok({ session, store, cart });
}
