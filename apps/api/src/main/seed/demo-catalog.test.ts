import { storeId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../adapters/persistence/in-memory/in-memory-repositories.js';
import { demoCatalogProducts, seedDemoCatalog } from './demo-catalog.js';

const STORE = storeId('store-demo');

describe('demo catalog (test data)', () => {
  const products = demoCatalogProducts(STORE);

  it('has valid Mexican barcodes, prices and weighed produce for the demo store', () => {
    const unit = products.filter((p) => p.pricing.kind === 'unit');
    const weighed = products.filter((p) => p.pricing.kind === 'weighted');
    expect(unit.length).toBeGreaterThanOrEqual(40);
    expect(weighed.length).toBeGreaterThanOrEqual(5);
    for (const p of unit) {
      expect(p.barcode?.value).toMatch(/^750\d{10}$/);
      expect(p.storeId).toBe(STORE);
    }
  });

  it('flags the products the exit always counts', () => {
    const flagged = products.filter((p) => p.requiresCheck);
    expect(flagged.length).toBeGreaterThan(0);
    // Most products are not flagged: a targeted check is cheap only if it is rare.
    expect(flagged.length).toBeLessThan(products.length / 4);
  });

  it('has unique barcodes, item codes and ids', () => {
    const codes = products.map(
      (p) => p.barcode?.value ?? (p.pricing.kind === 'weighted' ? p.pricing.itemCode : ''),
    );
    expect(new Set(codes).size).toBe(products.length);
    expect(new Set(products.map((p) => p.id)).size).toBe(products.length);
  });

  it('seeds an empty store once and never overwrites an existing inventory', async () => {
    const repos = inMemoryRepositories();
    expect(await seedDemoCatalog(repos, STORE)).toBe(products.length);
    expect(await seedDemoCatalog(repos, STORE)).toBe(0);

    const first = products.find((p) => p.barcode !== null);
    if (!first?.barcode) throw new Error('catalog has no barcoded products');
    expect((await repos.catalog.findByBarcode(STORE, first.barcode))?.id).toBe(first.id);
  });
});
