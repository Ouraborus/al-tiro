import type { Checkout, CheckoutId } from '@al-tiro/domain';

/** Port: checkout persistence. SQLite adapter and contract suite arrive with #9. */
export interface CheckoutRepository {
  findById(id: CheckoutId): Promise<Checkout | null>;
  save(checkout: Checkout): Promise<void>;
}
