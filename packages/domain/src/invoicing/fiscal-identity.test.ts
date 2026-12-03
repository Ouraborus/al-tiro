import { describe, expect, it } from 'vitest';
import {
  FOREIGN_GENERIC_RFC,
  PUBLIC_GENERAL_RFC,
  isGenericRfc,
  isValidPostalCode,
  isValidRatePpm,
  isValidRfc,
  normalizeRfc,
  taxOn,
} from './fiscal-identity.js';
import { Money } from '../money/money.js';

describe('fiscal identity', () => {
  it('accepts RFC shapes of personas morales and físicas, including Ñ and &', () => {
    expect(isValidRfc('ABC010101AB1')).toBe(true);
    expect(isValidRfc('GODE561231GR8')).toBe(true);
    expect(isValidRfc('Ñ&A010101AB1')).toBe(true);
    expect(isValidRfc(' gode 561231 gr8 ')).toBe(true);
  });

  it('rejects malformed RFCs', () => {
    for (const rfc of [
      '',
      'AB010101AB1',
      'ABCDE010101AB1',
      'ABC01010AB1',
      'ABC010101AB',
      'ABC-010101-AB1',
      'ABC011301AB1',
      'ABC010132AB1',
      'ABC010100AB1',
      'ABC010101ABZ',
    ])
      expect(isValidRfc(rfc)).toBe(false);
  });

  it('normalises spacing and case', () => {
    expect(normalizeRfc(' gode561231 gr8')).toBe('GODE561231GR8');
  });

  it('recognises the generic RFCs', () => {
    expect(isValidRfc(PUBLIC_GENERAL_RFC)).toBe(true);
    expect(isGenericRfc('xaxx010101000')).toBe(true);
    expect(isGenericRfc(FOREIGN_GENERIC_RFC)).toBe(true);
    expect(isGenericRfc('GODE561231GR8')).toBe(false);
  });

  it('checks postal codes and rates', () => {
    expect(isValidPostalCode('06600')).toBe(true);
    expect(isValidPostalCode('6600')).toBe(false);
    expect(isValidPostalCode('0660A')).toBe(false);
    expect(isValidRatePpm(160_000)).toBe(true);
    expect(isValidRatePpm(0)).toBe(true);
    expect(isValidRatePpm(0.16)).toBe(false);
    expect(isValidRatePpm(-1)).toBe(false);
    expect(isValidRatePpm(1_600_000)).toBe(true);
    expect(isValidRatePpm(3_000_001)).toBe(false);
  });

  it('rounds tax half-up to the centavo, including exact halves', () => {
    expect(taxOn(Money.of(8_621), 160_000)).toEqual(Money.of(1_379)); // 1,379.36
    expect(taxOn(Money.of(5), 300_000)).toEqual(Money.of(2)); // 1.5 → 2
    expect(taxOn(Money.of(15), 100_000)).toEqual(Money.of(2)); // 1.5 → 2
    expect(taxOn(Money.of(14), 100_000)).toEqual(Money.of(1)); // 1.4 → 1
  });
});
