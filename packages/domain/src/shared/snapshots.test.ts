import { aPaidCheckout, aWeighedProduct, anOpenCart } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { Cart } from '../cart/cart.js';
import { Checkout } from '../checkout/checkout.js';
import { Receipt } from '../receipt/receipt.js';
import { ShoppingSession } from '../session/shopping-session.js';
import { receiptId, sessionId, storeId } from './ids.js';

describe('snapshots (persistence round trip)', () => {
  it('Cart keeps lines, status and the weighed-line sequence', () => {
    const tomato = aWeighedProduct();
    const two = anOpenCart().addWeighed(tomato, 500);
    if (!two.ok) throw new Error('setup');
    const withRemoval = two.value.removeLine('p-jitomate#1');
    if (!withRemoval.ok) throw new Error('setup');

    const restored = Cart.restore(withRemoval.value.toSnapshot());
    expect(restored.toSnapshot()).toEqual(withRemoval.value.toSnapshot());
    const next = restored.addWeighed(tomato, 100);
    expect(next.ok && next.value.lines.map((l) => l.key)).toEqual(['p-jitomate#2']);
  });

  it('Checkout keeps its payment state', () => {
    const paid = aPaidCheckout();
    const restored = Checkout.restore(paid.toSnapshot());
    expect(restored.toSnapshot()).toEqual(paid.toSnapshot());
    expect(restored.status).toBe('paid');
  });

  it('Receipt keeps its verification state', () => {
    const issued = Receipt.issue({ id: receiptId('r-1'), checkout: aPaidCheckout(), now: new Date() });
    if (!issued.ok) throw new Error('setup');
    const scanned = issued.value.receipt.verify({
      storeId: issued.value.receipt.storeId,
      now: new Date(),
      scanId: 'scan-1',
    }).receipt;
    expect(Receipt.restore(scanned.toSnapshot()).toSnapshot()).toEqual(scanned.toSnapshot());
  });

  it('ShoppingSession round-trips', () => {
    const session = ShoppingSession.start({ id: sessionId('s-1'), storeId: storeId('st'), now: new Date() });
    expect(ShoppingSession.restore(session.toSnapshot()).toSnapshot()).toEqual(session.toSnapshot());
  });
});
