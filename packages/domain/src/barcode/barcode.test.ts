import { BARCODES } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { Barcode, gs1CheckDigit, parseVariableMeasure } from './barcode.js';

const parse = (raw: string): Barcode => {
  const result = Barcode.parse(raw);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

/** Builds a scale label 2X IIIII VVVVV C with a correct check digit. */
const scaleLabel = (body12: string): string => `${body12}${gs1CheckDigit(body12)}`;

describe('Barcode.parse', () => {
  it('accepts a valid EAN-13', () => {
    expect(parse(BARCODES.ean13)).toMatchObject({ value: BARCODES.ean13, format: 'EAN-13' });
  });

  it('normalizes UPC-A to EAN-13 with a leading zero', () => {
    expect(parse(BARCODES.upcA)).toMatchObject({ value: `0${BARCODES.upcA}`, format: 'EAN-13' });
  });

  it('accepts a valid EAN-8', () => {
    expect(parse(BARCODES.ean8)).toMatchObject({ value: BARCODES.ean8, format: 'EAN-8' });
  });

  it('trims scanner whitespace', () => {
    expect(parse(` ${BARCODES.ean13}\n`).value).toBe(BARCODES.ean13);
  });

  it('rejects a wrong check digit', () => {
    expect(Barcode.parse('4006381333932')).toEqual({ ok: false, error: 'invalid-checksum' });
  });

  it.each(['', 'abc', '12345', '40063813339311', '4006-381333931'])('rejects malformed input "%s"', (raw) => {
    expect(Barcode.parse(raw)).toEqual({ ok: false, error: 'invalid-format' });
  });

  it('compares by canonical value', () => {
    expect(parse(BARCODES.upcA).equals(parse(`0${BARCODES.upcA}`))).toBe(true);
  });
});

describe('variable-measure scale labels', () => {
  it('detects restricted-circulation EAN-13 (prefix 2)', () => {
    expect(parse(scaleLabel('200042012345')).isVariableMeasure()).toBe(true);
    expect(parse(BARCODES.ean13).isVariableMeasure()).toBe(false);
    expect(parse(BARCODES.ean8).isVariableMeasure()).toBe(false);
  });

  it('extracts item code and embedded weight', () => {
    const label = parse(scaleLabel('200004200745')); // item 00042, 745 g
    expect(parseVariableMeasure(label, 'weight')).toEqual({
      ok: true,
      value: { itemCode: '00042', kind: 'weight', value: 745 },
    });
  });

  it('extracts an embedded price in centavos', () => {
    const label = parse(scaleLabel('210042002451')); // item 00420, $24.51
    expect(parseVariableMeasure(label, 'price')).toEqual({
      ok: true,
      value: { itemCode: '00420', kind: 'price', value: 2_451 },
    });
  });

  it('rejects regular barcodes and zero values', () => {
    expect(parseVariableMeasure(parse(BARCODES.ean13), 'weight')).toEqual({
      ok: false,
      error: 'not-variable-measure',
    });
    expect(parseVariableMeasure(parse(scaleLabel('200004200000')), 'weight')).toEqual({
      ok: false,
      error: 'zero-value',
    });
  });
});
