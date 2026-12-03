import { ProductTaxDto } from '@al-tiro/contracts';
import { RETAIL_UNIT_KEYS, createTaxProfile } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';

/**
 * The HTTP contract copies the domain's lists (contracts depend only on zod). This keeps the two
 * from drifting: every value one side accepts, the other accepts too (#135).
 */
describe('product tax data: contract and domain agree', () => {
  const IVA = ['rate-16', 'rate-0', 'exempt', 'none'] as const;

  it('accepts exactly the domain unit keys and IVA treatments', () => {
    expect([...ProductTaxDto.shape.unitKey.options].sort()).toEqual([...RETAIL_UNIT_KEYS].sort());
    expect([...ProductTaxDto.shape.iva.options].sort()).toEqual([...IVA].sort());
    for (const unitKey of RETAIL_UNIT_KEYS)
      for (const iva of IVA) {
        const input = { productKey: '50202306', unitKey, iva };
        expect(ProductTaxDto.safeParse(input).success).toBe(true);
        expect(createTaxProfile(input).ok).toBe(true);
      }
  });

  it('rejects on both sides what either rejects', () => {
    for (const input of [
      { productKey: '50202306', unitKey: 'KG', iva: 'rate-16' },
      { productKey: '50202306', unitKey: 'H87', iva: 'rate-8' },
      { productKey: '5020230', unitKey: 'H87', iva: 'rate-16' },
    ]) {
      expect(ProductTaxDto.safeParse(input).success).toBe(false);
      expect(createTaxProfile(input).ok).toBe(false);
    }
  });
});
