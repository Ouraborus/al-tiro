import { isValidEan13 } from '../barcodes/ean13.js';

export type CatalogRowStatus = 'valid' | 'invalid';

export interface CatalogRowValidation {
  readonly index: number;
  readonly status: CatalogRowStatus;
  readonly reasons: string[];
}

export interface CatalogValidation {
  readonly rows: CatalogRowValidation[];
  readonly validCount: number;
  readonly invalidCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateRow(
  row: Record<string, unknown>,
  index: number,
  barcodeCounts: ReadonlyMap<string, number>,
): CatalogRowValidation {
  const reasons: string[] = [];

  const name = row['name'];
  if (typeof name !== 'string' || name.trim().length === 0) {
    reasons.push('Name is required.');
  } else if (name.trim().length > 80) {
    reasons.push('Name must be 80 characters or fewer.');
  }

  const priceCentavos = row['priceCentavos'];
  if (typeof priceCentavos !== 'number' || !Number.isSafeInteger(priceCentavos) || priceCentavos <= 0) {
    reasons.push('Price must be a positive integer in centavos.');
  }

  const barcode = row['barcode'];
  if (barcode !== undefined && barcode !== null) {
    if (typeof barcode !== 'string' || !isValidEan13(barcode)) {
      reasons.push('Barcode must be a valid EAN-13 code.');
    }
    if (typeof barcode === 'string' && (barcodeCounts.get(barcode) ?? 0) > 1) {
      reasons.push('Duplicate barcode in catalog.');
    }
  }

  const status: CatalogRowStatus = reasons.length === 0 ? 'valid' : 'invalid';
  return { index, status, reasons };
}

/**
 * Validates pasted or uploaded catalog rows: name, integer centavos price and optional EAN-13
 * barcode. Every row is reported in order with the reasons it failed, if any.
 */
export function validateCatalog(rows: unknown[]): CatalogValidation {
  const barcodeCounts = new Map<string, number>();
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const barcode = row['barcode'];
    if (typeof barcode === 'string') {
      barcodeCounts.set(barcode, (barcodeCounts.get(barcode) ?? 0) + 1);
    }
  }

  const results = rows.map((row, index) => {
    if (!isRecord(row)) {
      return { index, status: 'invalid' as const, reasons: ['Row must be an object.'] };
    }
    return validateRow(row, index, barcodeCounts);
  });
  const invalidCount = results.filter((result) => result.status === 'invalid').length;
  return { rows: results, validCount: results.length - invalidCount, invalidCount };
}
