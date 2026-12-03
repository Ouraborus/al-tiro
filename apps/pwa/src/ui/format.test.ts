import { describe, expect, it } from 'vitest';
import { formatMoney, splitMoney } from './format';

describe('money formatting (es-MX, MXN)', () => {
  it('formats integer centavos as pesos', () => {
    expect(formatMoney(2650)).toBe('$26.50');
    expect(formatMoney(0)).toBe('$0.00');
    expect(formatMoney(123456)).toBe('$1,234.56');
  });

  it('splits pesos, separator and cents for display', () => {
    expect(splitMoney(18640)).toEqual({ whole: '$186', separator: '.', fraction: '40' });
    expect(splitMoney(100000)).toEqual({ whole: '$1,000', separator: '.', fraction: '00' });
    expect(splitMoney(5)).toEqual({ whole: '$0', separator: '.', fraction: '05' });
  });

  it('formats from exact decimal text, never centavos / 100 (#151)', () => {
    // Amounts whose /100 float is not exact still print their exact centavos.
    expect(formatMoney(1)).toBe('$0.01');
    expect(formatMoney(29)).toBe('$0.29');
    expect(formatMoney(100_000_000_000)).toBe('$1,000,000,000.00');
    expect(formatMoney(-2650)).toBe('-$26.50');
    expect(() => formatMoney(1.5)).toThrow();
  });
});
