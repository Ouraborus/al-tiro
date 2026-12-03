/**
 * Integer centavos → `"86.50"`, with string operations only: no division, no floating point, no
 * library. Kept apart from `money.ts` so the PWA can format amounts exactly without bundling
 * decimal.js (ADR-0014).
 */
export function centavosToDecimalText(centavos: number): string {
  if (!Number.isSafeInteger(centavos) || centavos < 0) throw new Error(`Invalid centavos ${centavos}`);
  const digits = String(centavos).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
