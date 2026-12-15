import { describe, expect, it } from 'vitest';
import { checkDigit, isValidEan13, issueInStoreCodes } from './ean13.js';

describe('checkDigit', () => {
  it('computes known EAN-13 check digits', () => {
    expect(checkDigit('400638133393')).toBe(1);
    expect(checkDigit('750999000001')).toBe(2);
    expect(checkDigit('978030640615')).toBe(7);
    expect(checkDigit('000000000000')).toBe(0);
  });

  it('rejects input that is not exactly 12 ASCII digits', () => {
    for (const raw of ['', '40063813339', '4006381333931', '40063813339a', ' 400638133393']) {
      expect(() => checkDigit(raw)).toThrow();
    }
  });
});

describe('isValidEan13', () => {
  it('accepts known valid EAN-13 codes', () => {
    expect(isValidEan13('4006381333931')).toBe(true);
    expect(isValidEan13('7509990000012')).toBe(true);
    expect(isValidEan13('2000000000015')).toBe(true);
  });

  it('rejects wrong check digits and malformed input', () => {
    expect(isValidEan13('4006381333932')).toBe(false);
    expect(isValidEan13('7509990000013')).toBe(false);
    expect(isValidEan13('')).toBe(false);
    expect(isValidEan13('400638133393')).toBe(false);
    expect(isValidEan13('40063813339311')).toBe(false);
    expect(isValidEan13('4006-381333931')).toBe(false);
    expect(isValidEan13(' 4006381333931')).toBe(false);
    expect(isValidEan13('400638133393a')).toBe(false);
  });
});

describe('issueInStoreCodes', () => {
  it('issues sequential prefix 20 codes with valid check digits', () => {
    const codes = issueInStoreCodes([], 3);
    expect(codes).toEqual(['2000000000015', '2000000000022', '2000000000039']);
    for (const code of codes) {
      expect(code).toMatch(/^20\d{11}$/);
      expect(isValidEan13(code)).toBe(true);
    }
  });

  it('continues after the highest existing in-store code', () => {
    const existing = ['4006381333931', '2000000000015', '2000000000121', '7509990000012'];
    expect(issueInStoreCodes(existing, 2)).toEqual(['2000000000138', '2000000000145']);
  });

  it('ignores existing codes outside the prefix 20 range', () => {
    const existing = ['2900000000002', '4006381333931'];
    expect(issueInStoreCodes(existing, 1)).toEqual(['2000000000015']);
  });

  it('never repeats an existing code and deduplicates input', () => {
    const existing = ['2000000000015', '2000000000015'];
    const codes = issueInStoreCodes(existing, 4);
    expect(new Set(codes).size).toBe(4);
    expect(codes.some((code) => existing.includes(code))).toBe(false);
    expect(codes[0]).toBe('2000000000022');
  });

  it('returns no codes when count is zero', () => {
    expect(issueInStoreCodes(['2000000000015'], 0)).toEqual([]);
  });

  it('rejects a negative, fractional or unsafe count', () => {
    for (const count of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => issueInStoreCodes([], count)).toThrow(RangeError);
    }
  });

  it('refuses to overflow the ten-digit counter', () => {
    const body = '209999999999';
    const maxCode = `${body}${checkDigit(body)}`;
    expect(isValidEan13(maxCode)).toBe(true);
    expect(() => issueInStoreCodes([maxCode], 1)).toThrow(RangeError);
  });
});
