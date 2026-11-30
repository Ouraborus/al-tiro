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
});
