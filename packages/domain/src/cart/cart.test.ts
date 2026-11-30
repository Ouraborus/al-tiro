import { OTHER_STORE, aUnitProduct, aWeighedProduct, anOpenCart } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import type { Result } from '../shared/result.js';
import { Cart } from './cart.js';
import { cartId, sessionId, storeId } from '../shared/ids.js';

const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(`Expected ok, got ${result.error}`);
  return result.value;
};

const milk = aUnitProduct(); // $26.50
const bread = aUnitProduct({ id: 'p-pan', name: 'Pan de caja', priceCentavos: 4_200 });
const tomato = aWeighedProduct(); // $32.90/kg

describe('Cart', () => {
  it('starts open and empty with the default quick-lane limit of 10', () => {
    const cart = anOpenCart();
    expect(cart.status).toBe('open');
    expect(cart.isEmpty).toBe(true);
    expect(cart.total.centavos).toBe(0);
    expect(cart.rules.maxItems).toBe(10);
  });

  it('rejects an invalid quick-lane limit', () => {
    expect(() =>
      Cart.open({
        id: cartId('c'),
        storeId: storeId('s'),
        sessionId: sessionId('x'),
        rules: { maxItems: 0 },
      }),
    ).toThrow();
  });

  describe('unit products', () => {
    it('merges repeated scans of the same product into one line', () => {
      const cart = value(value(anOpenCart().addUnits(milk)).addUnits(milk, 2));
      expect(cart.lines).toHaveLength(1);
      expect(cart.lines[0]).toMatchObject({ kind: 'unit', quantity: 3 });
      expect(cart.total.centavos).toBe(7_950);
      expect(cart.itemCount).toBe(3);
    });

    it('keeps different products on separate lines and totals them', () => {
      const cart = value(value(anOpenCart().addUnits(milk)).addUnits(bread));
      expect(cart.lines.map((l) => l.name)).toEqual(['Leche entera 1 L', 'Pan de caja']);
      expect(cart.total.centavos).toBe(6_850);
    });

    it('does not mutate the previous cart', () => {
      const empty = anOpenCart();
      value(empty.addUnits(milk));
      expect(empty.isEmpty).toBe(true);
    });

    it.each([0, -1, 1.5])('rejects quantity %s', (q) => {
      expect(anOpenCart().addUnits(milk, q)).toEqual({ ok: false, error: 'invalid-quantity' });
    });

    it('rejects adding a weighed product as units', () => {
      expect(anOpenCart().addUnits(tomato)).toEqual({ ok: false, error: 'wrong-pricing-kind' });
    });
  });

  describe('weighed products', () => {
    it('prices by weight and keeps each weighing on its own line', () => {
      const cart = value(value(anOpenCart().addWeighed(tomato, 500)).addWeighed(tomato, 1_000));
      expect(cart.lines.map((l) => l.key)).toEqual(['p-jitomate#1', 'p-jitomate#2']);
      expect(cart.lines.map((l) => l.total.centavos)).toEqual([1_645, 3_290]);
      expect(cart.itemCount).toBe(2);
    });

    it('never reuses a line key after a removal', () => {
      const two = value(value(anOpenCart().addWeighed(tomato, 500)).addWeighed(tomato, 600));
      const afterRemoval = value(two.removeLine('p-jitomate#2'));
      const again = value(afterRemoval.addWeighed(tomato, 700));
      expect(again.lines.map((l) => l.key)).toEqual(['p-jitomate#1', 'p-jitomate#3']);
    });

    it.each([0, -10, 12.5, 100_001])('rejects weight %s g', (grams) => {
      expect(anOpenCart().addWeighed(tomato, grams)).toEqual({ ok: false, error: 'invalid-weight' });
    });

    it('rejects adding a unit product by weight', () => {
      expect(anOpenCart().addWeighed(milk, 500)).toEqual({ ok: false, error: 'wrong-pricing-kind' });
    });
  });

  describe('multi-tenant isolation', () => {
    it('rejects products from another store', () => {
      const foreign = aUnitProduct({ store: OTHER_STORE });
      expect(anOpenCart().addUnits(foreign)).toEqual({ ok: false, error: 'product-from-another-store' });
      expect(anOpenCart().addWeighed(aWeighedProduct({ store: OTHER_STORE }), 100)).toEqual({
        ok: false,
        error: 'product-from-another-store',
      });
    });
  });

  describe('quick-lane limit', () => {
    const small = anOpenCart({ rules: { maxItems: 3 } });

    it('allows exactly the limit', () => {
      expect(value(small.addUnits(milk, 3)).itemCount).toBe(3);
    });

    it('rejects going over the limit with units or weighings', () => {
      const full = value(small.addUnits(milk, 3));
      expect(full.addUnits(bread)).toEqual({ ok: false, error: 'quick-lane-limit-exceeded' });
      expect(full.addWeighed(tomato, 100)).toEqual({ ok: false, error: 'quick-lane-limit-exceeded' });
      expect(small.addUnits(milk, 4)).toEqual({ ok: false, error: 'quick-lane-limit-exceeded' });
    });

    it('checks the limit when raising a quantity', () => {
      const cart = value(small.addUnits(milk, 2));
      expect(cart.setQuantity('p-leche', 4)).toEqual({ ok: false, error: 'quick-lane-limit-exceeded' });
      expect(value(cart.setQuantity('p-leche', 3)).itemCount).toBe(3);
    });
  });

  describe('editing', () => {
    const cart = value(value(anOpenCart().addUnits(milk, 2)).addWeighed(tomato, 500));

    it('changes a unit line quantity and recomputes its total', () => {
      const updated = value(cart.setQuantity('p-leche', 1));
      expect(updated.lines[0]).toMatchObject({ quantity: 1 });
      expect(updated.lines[0]?.total.centavos).toBe(2_650);
    });

    it('removes a line when quantity is set to zero', () => {
      expect(value(cart.setQuantity('p-leche', 0)).lines.map((l) => l.key)).toEqual(['p-jitomate#1']);
    });

    it('rejects quantity changes on weighed lines, unknown lines and bad values', () => {
      expect(cart.setQuantity('p-jitomate#1', 2)).toEqual({ ok: false, error: 'wrong-pricing-kind' });
      expect(cart.setQuantity('nope', 1)).toEqual({ ok: false, error: 'line-not-found' });
      expect(cart.setQuantity('p-leche', -1)).toEqual({ ok: false, error: 'invalid-quantity' });
      expect(cart.removeLine('nope')).toEqual({ ok: false, error: 'line-not-found' });
    });
  });

  describe('locking for checkout', () => {
    it('cannot lock an empty cart', () => {
      expect(anOpenCart().lock()).toEqual({ ok: false, error: 'empty-cart' });
    });

    it('rejects every change while locked, and unlocks for a retry', () => {
      const locked = value(value(anOpenCart().addUnits(milk)).lock());
      expect(locked.status).toBe('locked');
      expect(locked.lock()).toEqual({ ok: false, error: 'cart-locked' });
      expect(locked.addUnits(milk)).toEqual({ ok: false, error: 'cart-locked' });
      expect(locked.addWeighed(tomato, 100)).toEqual({ ok: false, error: 'cart-locked' });
      expect(locked.setQuantity('p-leche', 2)).toEqual({ ok: false, error: 'cart-locked' });
      expect(locked.removeLine('p-leche')).toEqual({ ok: false, error: 'cart-locked' });

      const reopened = locked.unlock();
      expect(reopened.status).toBe('open');
      expect(value(reopened.addUnits(milk)).itemCount).toBe(2);
    });
  });
});
