import { describe, expect, it } from 'vitest';
import { validateCatalog } from './validate-catalog.js';

describe('validateCatalog', () => {
  it('accepts valid rows, with and without a barcode', () => {
    const result = validateCatalog([
      { name: 'Leche entera 1 L', priceCentavos: 2650, barcode: '4006381333931' },
      { name: 'Agua 1 L', priceCentavos: 1200 },
      { name: 'Jabon', priceCentavos: 1900, barcode: '7509990000012' },
      { name: 'Producto sin codigo', priceCentavos: 100, barcode: null },
    ]);
    expect(result).toEqual({
      rows: [
        { index: 0, status: 'valid', reasons: [] },
        { index: 1, status: 'valid', reasons: [] },
        { index: 2, status: 'valid', reasons: [] },
        { index: 3, status: 'valid', reasons: [] },
      ],
      validCount: 4,
      invalidCount: 0,
    });
  });

  it('checks the name: required, not blank and at most 80 characters', () => {
    const result = validateCatalog([
      { name: '', priceCentavos: 100 },
      { name: '   ', priceCentavos: 100 },
      { name: 42, priceCentavos: 100 },
      { name: 'a'.repeat(81), priceCentavos: 100 },
      { name: 'a'.repeat(80), priceCentavos: 100 },
    ]);
    expect(result.rows.map((row) => row.status)).toEqual([
      'invalid',
      'invalid',
      'invalid',
      'invalid',
      'valid',
    ]);
    expect(result.rows[0]?.reasons.join(' ')).toMatch(/name/i);
    expect(result.rows[3]?.reasons.join(' ')).toMatch(/80/);
    expect(result.validCount).toBe(1);
    expect(result.invalidCount).toBe(4);
  });

  it('rejects zero, negative, decimal, string and non-finite prices', () => {
    const result = validateCatalog([
      { name: 'A', priceCentavos: 0 },
      { name: 'B', priceCentavos: -10 },
      { name: 'C', priceCentavos: 12.5 },
      { name: 'D', priceCentavos: '100' },
      { name: 'E', priceCentavos: Number.NaN },
      { name: 'F', priceCentavos: Number.POSITIVE_INFINITY },
      { name: 'G' },
      { name: 'H', priceCentavos: 1 },
    ]);
    expect(result.rows.slice(0, 7).every((row) => row.status === 'invalid')).toBe(true);
    for (const row of result.rows.slice(0, 7)) expect(row.reasons.join(' ')).toMatch(/price/i);
    expect(result.rows[7]).toEqual({ index: 7, status: 'valid', reasons: [] });
  });

  it('rejects malformed barcodes and wrong check digits', () => {
    const result = validateCatalog([
      { name: 'A', priceCentavos: 100, barcode: '4006381333932' },
      { name: 'B', priceCentavos: 100, barcode: '12345' },
      { name: 'C', priceCentavos: 100, barcode: '' },
      { name: 'D', priceCentavos: 100, barcode: 1234567890123 },
    ]);
    expect(result.rows.every((row) => row.status === 'invalid')).toBe(true);
    for (const row of result.rows) expect(row.reasons.join(' ')).toMatch(/barcode|EAN-13/i);
  });

  it('flags every row that shares a duplicate barcode', () => {
    const result = validateCatalog([
      { name: 'A', priceCentavos: 100, barcode: '4006381333931' },
      { name: 'B', priceCentavos: 200, barcode: '4006381333931' },
      { name: 'C', priceCentavos: 300, barcode: '7509990000012' },
      { name: 'D', priceCentavos: 400 },
      { name: 'E', priceCentavos: 500 },
    ]);
    expect(result.rows.map((row) => row.status)).toEqual(['invalid', 'invalid', 'valid', 'valid', 'valid']);
    expect(result.rows[0]?.reasons.join(' ')).toMatch(/duplicate/i);
    expect(result.rows[1]?.reasons.join(' ')).toMatch(/duplicate/i);
    expect(result.validCount).toBe(3);
    expect(result.invalidCount).toBe(2);
  });

  it('reports every problem on a row and rejects non-object rows', () => {
    const result = validateCatalog([
      { name: '', priceCentavos: 10.5, barcode: 'bad' },
      null,
      ['Leche', 100],
      'Leche',
    ]);
    expect(result.rows[0]?.reasons).toHaveLength(3);
    expect(result.rows[0]?.status).toBe('invalid');
    for (const row of result.rows.slice(1)) {
      expect(row.status).toBe('invalid');
      expect(row.reasons.length).toBeGreaterThan(0);
    }
    expect(result.validCount).toBe(0);
    expect(result.invalidCount).toBe(4);
  });

  it('uses short English sentences for reasons', () => {
    const result = validateCatalog([
      { name: '', priceCentavos: -1, barcode: '4006381333932' },
      { name: 'A', priceCentavos: 100, barcode: '4006381333931' },
      { name: 'B', priceCentavos: 100, barcode: '4006381333931' },
    ]);
    for (const row of result.rows) {
      for (const reason of row.reasons) {
        expect(reason).toMatch(/^[A-Z][^.!?]*\.$/);
      }
    }
  });
});
