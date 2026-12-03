import { BARCODES, DEMO_STORE } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { Barcode } from '../barcode/barcode.js';
import { Money } from '../money/money.js';
import { productId } from '../shared/ids.js';
import { createProduct, isInvoiceable, type ProductProps } from './product.js';

const barcode = (() => {
  const r = Barcode.parse(BARCODES.ean13);
  if (!r.ok) throw new Error(r.error);
  return r.value;
})();

const unit: ProductProps = {
  id: productId('p-1'),
  storeId: DEMO_STORE,
  name: '  Huevo blanco 12 pzas ',
  barcode,
  pricing: { kind: 'unit', price: Money.of(4_590) },
};

describe('createProduct', () => {
  it('keeps confirmed tax data, and a product without it cannot be invoiced', () => {
    const tax = {
      productKey: '50131700',
      unitKey: 'H87' as const,
      iva: 'rate-0' as const,
      iepsRatePpm: null,
    };
    const withTax = createProduct({ ...unit, tax });
    const without = createProduct(unit);
    if (!withTax.ok || !without.ok) throw new Error('fixture');
    expect(withTax.value.tax).toEqual(tax);
    expect(isInvoiceable(withTax.value)).toBe(true);
    expect('tax' in without.value).toBe(false);
    expect(isInvoiceable(without.value)).toBe(false);
  });

  it('creates a unit product and trims its name', () => {
    const result = createProduct(unit);
    expect(result.ok && result.value.name).toBe('Huevo blanco 12 pzas');
  });

  it('creates a weighed product identified by item code', () => {
    const result = createProduct({
      ...unit,
      barcode: null,
      pricing: { kind: 'weighted', pricePerKg: Money.of(2_990), itemCode: '00042' },
    });
    expect(result.ok).toBe(true);
  });

  it.each<[string, Partial<ProductProps>, string]>([
    ['blank name', { name: '   ' }, 'empty-name'],
    ['free unit product', { pricing: { kind: 'unit', price: Money.ZERO } }, 'zero-price'],
    ['unit product without barcode', { barcode: null }, 'missing-barcode'],
    [
      'free weighed product',
      { pricing: { kind: 'weighted', pricePerKg: Money.ZERO, itemCode: '00042' } },
      'zero-price',
    ],
    [
      'weighed product with malformed item code',
      { pricing: { kind: 'weighted', pricePerKg: Money.of(100), itemCode: '42' } },
      'invalid-item-code',
    ],
  ])('rejects %s', (_label, overrides, error) => {
    expect(createProduct({ ...unit, ...overrides })).toEqual({ ok: false, error });
  });
});
