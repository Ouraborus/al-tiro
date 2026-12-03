import { OTHER_STORE, aLockedCart, aUnitProduct, aWeighedProduct, anOpenCart } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import type { Result } from '../shared/result.js';
import { Cart, MAX_REMEMBERED_SCANS } from './cart.js';
import { cartId, sessionId, storeId } from '../shared/ids.js';

const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(`Expected ok, got ${result.error}`);
  return result.value;
};

const milk = aUnitProduct(); // $26.50
const bread = aUnitProduct({ id: 'p-pan', name: 'Pan de caja', priceCentavos: 4_200 });
const tomato = aWeighedProduct(); // $32.90/kg

describe('Cart', () => {
  it('starts open and empty', () => {
    const cart = anOpenCart();
    expect(cart.status).toBe('open');
    expect(cart.isEmpty).toBe(true);
    expect(cart.total.centavos).toBe(0);
  });

  it('restores snapshots written before the item limit was removed', () => {
    const cart = value(anOpenCart().addUnits(milk, 2));
    const legacy = { ...cart.toSnapshot(), rules: { maxItems: 10 } };
    const restored = Cart.restore(legacy);
    expect(restored.itemCount).toBe(2);
    expect(restored.toSnapshot()).not.toHaveProperty('rules');
    expect(restored.toSnapshot()).toEqual(cart.toSnapshot());
    expect(Cart.open({ id: cartId('c'), storeId: storeId('s'), sessionId: sessionId('x') }).isEmpty).toBe(
      true,
    );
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

  describe('basket size', () => {
    it('holds a full weekly shop: no item limit for units, weighings or quantity changes', () => {
      let cart = value(anOpenCart().addUnits(milk, 60));
      for (let i = 0; i < 15; i++) cart = value(cart.addWeighed(tomato, 250));
      cart = value(cart.addUnits(bread, 30));
      expect(cart.itemCount).toBe(105);
      cart = value(cart.setQuantity('p-leche', 120));
      expect(cart.itemCount).toBe(165);
      expect(cart.total.centavos).toBe(120 * 2_650 + 30 * 4_200 + 15 * 823);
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

describe('tax data snapshot on lines (#141)', () => {
  const sixteen = { productKey: '50202306', unitKey: 'H87', iva: 'rate-16' } as const;
  const zero = { productKey: '50221200', unitKey: 'KGM', iva: 'rate-0' } as const;
  const unwrapCart = (result: Result<Cart, string>): Cart => {
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };

  it('copies the product tax data onto unit and weighed lines', () => {
    const cart = unwrapCart(
      unwrapCart(anOpenCart().addUnits({ ...milk, tax: sixteen }, 2)).addWeighed(
        { ...tomato, tax: zero },
        500,
      ),
    );
    expect(cart.lines.map((line) => line.tax)).toEqual([sixteen, zero]);
  });

  it('leaves lines of products without tax data exactly as before', () => {
    const cart = unwrapCart(unwrapCart(anOpenCart().addUnits(milk)).addWeighed(tomato, 250));
    expect(cart.lines.every((line) => !('tax' in line))).toBe(true);
  });

  it('takes the current data when more units of the same product are added', () => {
    const first = unwrapCart(anOpenCart().addUnits({ ...milk, tax: sixteen }));
    const again = unwrapCart(first.addUnits({ ...milk, tax: { ...sixteen, iva: 'rate-0' } }));
    expect(again.lines).toHaveLength(1);
    expect(again.lines[0]?.tax?.iva).toBe('rate-0');
  });

  it('drops the snapshot on re-add when the catalog no longer has tax data', () => {
    const first = unwrapCart(anOpenCart().addUnits({ ...milk, tax: sixteen }));
    const again = unwrapCart(first.addUnits(milk));
    expect(again.lines[0]).not.toHaveProperty('tax');
  });

  it('keeps the snapshot through quantity changes and the cart snapshot', () => {
    const cart = unwrapCart(
      unwrapCart(anOpenCart().addUnits({ ...milk, tax: sixteen })).setQuantity(milk.id, 3),
    );
    expect(Cart.restore(cart.toSnapshot()).lines[0]?.tax).toEqual(sixteen);
  });
});

describe('applied scan ids for retry dedupe (#183)', () => {
  const SCAN_A = '2f4b54c8-7d0a-4f0e-9a1b-1c2d3e4f5a6b';
  const SCAN_B = '9e8d7c6b-5a49-4382-9170-6f5e4d3c2b1a';

  it('remembers an applied scan id and reports it as already applied', () => {
    const cart = value(anOpenCart().addUnits(milk)).recordScan(SCAN_A);
    expect(cart.hasAppliedScan(SCAN_A)).toBe(true);
    expect(cart.hasAppliedScan(SCAN_B)).toBe(false);

    // Recording again must not grow the aggregate or change it.
    const again = cart.recordScan(SCAN_A);
    expect(again).toBe(cart);
    expect(again.toSnapshot().appliedScans).toEqual([SCAN_A]);

    const restored = Cart.restore(cart.toSnapshot());
    expect(restored.hasAppliedScan(SCAN_A)).toBe(true);
  });

  it('keeps the ids through line changes, locking and unlocking', () => {
    let cart = value(anOpenCart().addUnits(milk)).recordScan(SCAN_A);
    cart = value(cart.addUnits(bread));
    cart = value(cart.setQuantity('p-leche', 2));
    cart = value(cart.lock());
    cart = cart.unlock();
    expect(cart.hasAppliedScan(SCAN_A)).toBe(true);
    expect(cart.itemCount).toBe(3);
  });

  it('keeps only the most recent ids so the snapshot stays bounded', () => {
    let cart = anOpenCart();
    for (let i = 0; i < MAX_REMEMBERED_SCANS + 5; i += 1) cart = cart.recordScan(`scan-${i}`);
    expect(cart.toSnapshot().appliedScans).toHaveLength(MAX_REMEMBERED_SCANS);
    expect(cart.hasAppliedScan('scan-0')).toBe(false);
    expect(cart.hasAppliedScan(`scan-${MAX_REMEMBERED_SCANS + 4}`)).toBe(true);
  });

  it('restores snapshots written before the ids existed', () => {
    const legacy = anOpenCart().toSnapshot();
    expect(Cart.restore(legacy).hasAppliedScan(SCAN_A)).toBe(false);
  });
});

describe('write versions (#175)', () => {
  const initial = anOpenCart();

  it('starts at zero and bumps on every accepted mutation', () => {
    expect(initial.version).toBe(0);
    const added = value(initial.addUnits(milk, 2));
    expect(added.version).toBe(1);
    const locked = value(added.lock());
    expect(locked.version).toBe(2);
    expect(locked.unlock().version).toBe(3);
    expect(value(added.setQuantity('p-leche', 1)).version).toBe(2);
    expect(value(added.removeLine('p-leche')).version).toBe(2);
  });

  it('does not bump a no-op (re-recording an applied scan) and survives restore', () => {
    const scanned = value(anOpenCart().addUnits(milk)).recordScan('scan-1');
    expect(scanned.version).toBe(2);
    expect(scanned.recordScan('scan-1')).toBe(scanned);
    expect(Cart.restore(scanned.toSnapshot()).version).toBe(2);
  });

  it('starts a locked cart at the next version and keeps the former mutations', () => {
    const locked = aLockedCart();
    expect(locked.version).toBe(2);
    expect(Cart.restore(locked.toSnapshot()).version).toBe(2);
  });
});
