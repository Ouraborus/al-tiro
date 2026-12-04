import type {
  Cart,
  CartId,
  Checkout,
  CheckoutId,
  Receipt,
  ReceiptId,
  SessionId,
  ShoppingSession,
} from '@al-tiro/domain';

/**
 * The shopper-purchase tables the in-memory repositories share, the way the SQLite adapters share
 * one database file. Each repository still owns its table (the map it reads and writes); sharing
 * the object lets the retention sweeps cross-reference rows exactly as a SQL query does (#105):
 *
 * - a cart is dated by the expiry of the session that owns it;
 * - the unpaid-checkout sweep proves no receipt references the row;
 * - a receipt leaves in one operation together with its paid checkout.
 *
 * `inMemoryRepositories()` creates one instance and passes it to the four adapters; constructing
 * an adapter on its own gives it a private, empty store, which is what a focused unit test wants.
 */
export class InMemoryPurchaseData {
  readonly sessions = new Map<SessionId, ShoppingSession>();
  readonly carts = new Map<CartId, Cart>();
  readonly checkouts = new Map<CheckoutId, Checkout>();
  readonly receipts = new Map<ReceiptId, Receipt>();
}
