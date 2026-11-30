import { err, ok, type Result } from '../shared/result.js';

export type BarcodeError = 'invalid-format' | 'invalid-checksum';
export type BarcodeFormat = 'EAN-13' | 'EAN-8';

/**
 * A retail barcode (GTIN) with a verified check digit.
 * UPC-A (12 digits) is normalized to its EAN-13 form by prefixing a zero, so the same
 * product always has one canonical value.
 */
export class Barcode {
  private constructor(
    readonly value: string,
    readonly format: BarcodeFormat,
  ) {}

  static parse(raw: string): Result<Barcode, BarcodeError> {
    const digits = raw.trim();
    if (!/^\d+$/.test(digits)) return err('invalid-format');

    let normalized: string;
    let format: BarcodeFormat;
    if (digits.length === 13) [normalized, format] = [digits, 'EAN-13'];
    else if (digits.length === 12) [normalized, format] = [`0${digits}`, 'EAN-13'];
    else if (digits.length === 8) [normalized, format] = [digits, 'EAN-8'];
    else return err('invalid-format');

    if (gs1CheckDigit(normalized.slice(0, -1)) !== Number(normalized.at(-1))) return err('invalid-checksum');
    return ok(new Barcode(normalized, format));
  }

  /**
   * GS1 restricted-circulation numbers (EAN-13 starting with 2) are printed in-store,
   * typically by scales, and embed a price or weight. See `parseVariableMeasure`.
   */
  isVariableMeasure(): boolean {
    return this.format === 'EAN-13' && this.value.startsWith('2');
  }

  equals(other: Barcode): boolean {
    return this.value === other.value;
  }
}

/** GS1 mod-10 check digit for the given digits (without the check digit). */
export function gs1CheckDigit(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const digit = Number(digits[digits.length - 1 - i]);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

/** Whether the 5-digit value embedded in a scale label is a price (centavos) or a weight (grams). */
export type EmbeddedValueKind = 'price' | 'weight';

export interface VariableMeasure {
  /** 5-digit item code (PLU) the store assigned to the product. */
  readonly itemCode: string;
  readonly kind: EmbeddedValueKind;
  /** Centavos when kind is `price`, grams when kind is `weight`. */
  readonly value: number;
}

export type VariableMeasureError = 'not-variable-measure' | 'zero-value';

/**
 * Reads a scale label laid out as `2X IIIII VVVVV C`: prefix, 5-digit item code,
 * 5-digit value, check digit. Stores configure whether the value is a price or a weight.
 */
export function parseVariableMeasure(
  barcode: Barcode,
  kind: EmbeddedValueKind,
): Result<VariableMeasure, VariableMeasureError> {
  if (!barcode.isVariableMeasure()) return err('not-variable-measure');
  const value = Number(barcode.value.slice(7, 12));
  if (value === 0) return err('zero-value');
  return ok({ itemCode: barcode.value.slice(2, 7), kind, value });
}
