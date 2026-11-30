import { Barcode, Money } from '@al-tiro/domain';

/**
 * JSON encoding for domain snapshots. Value objects are tagged so they come back as real
 * instances: `{"$money": 2650}`, `{"$date": "2026-12-01T12:00:00.000Z"}`, `{"$barcode": "..."}`.
 */
export function encode(value: unknown): string {
  return JSON.stringify(value, function (this: Record<string, unknown>, key, replaced: unknown) {
    const original = key === '' ? replaced : this[key];
    if (original instanceof Date) return { $date: original.toISOString() };
    if (original instanceof Money) return { $money: original.centavos };
    if (original instanceof Barcode) return { $barcode: original.value };
    return replaced;
  });
}

export function decode<T>(text: string): T {
  return JSON.parse(text, (_key, value: unknown) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
    const record = value as Record<string, unknown>;
    if ('$date' in record) return new Date(String(record['$date']));
    if ('$money' in record) return Money.of(Number(record['$money']));
    if ('$barcode' in record) {
      const parsed = Barcode.parse(String(record['$barcode']));
      if (!parsed.ok) throw new Error(`Stored barcode is invalid: ${parsed.error}`);
      return parsed.value;
    }
    return value;
  }) as T;
}
