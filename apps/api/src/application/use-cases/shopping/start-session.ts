import {
  Cart,
  ShoppingSession,
  cartId,
  ok,
  err,
  sessionId,
  type Clock,
  type IdGenerator,
  type MerchantId,
} from '@al-tiro/domain';
import type { Repositories } from '../../ports/repositories/index.js';
import type { StoreDirectory } from '../../ports/store-directory.js';
import type { AppResult } from '../app-result.js';
import type { ShopperContext } from './session-access.js';

export interface StartSessionDependencies {
  readonly repos: Repositories;
  readonly stores: StoreDirectory;
  readonly clock: Clock;
  /** Must be unguessable: the session id is the shopper's credential. */
  readonly secureIds: IdGenerator;
}

/** The shopper scanned the entry QR: open a session and an empty cart. */
export class StartSession {
  constructor(private readonly deps: StartSessionDependencies) {}

  /**
   * `buyerAccountId` is set when the request carries a valid buyer account session (ADR-0020).
   * It is optional because the API also serves clients that open a visit without one; the PWA
   * always signs the buyer in first.
   */
  async execute(storeCode: string, buyerAccountId?: MerchantId): Promise<AppResult<ShopperContext>> {
    const store = await this.deps.stores.findByEntryCode(storeCode);
    if (!store) return err('store-not-found');

    const session = ShoppingSession.start({
      id: sessionId(this.deps.secureIds.next()),
      storeId: store.id,
      now: this.deps.clock.now(),
      ...(buyerAccountId === undefined ? {} : { buyerAccountId }),
    });
    const cart = Cart.open({
      id: cartId(this.deps.secureIds.next()),
      storeId: store.id,
      sessionId: session.id,
    });
    await this.deps.repos.sessions.save(session);
    await this.deps.repos.carts.save(cart);
    return ok({ session, store, cart });
  }
}
