// EAN-13 encoding (GS1 General Specifications, section 5.2). Shared by the printable barcode
// sheet (scripts/generate-barcode-sheet.mjs), the landing test guide's inline SVGs
// (scripts/lib/ean13-svg.mjs) and the E2E fake camera (e2e/support/).
const L = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
];
const G = [
  '0100111',
  '0110011',
  '0011011',
  '0100001',
  '0011101',
  '0111001',
  '0000101',
  '0010001',
  '0001001',
  '0010111',
];
const R = L.map((code) => [...code].map((bit) => (bit === '0' ? '1' : '0')).join(''));
const PARITY = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
];

export const gs1CheckDigit = (digits) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++)
    sum += Number(digits[digits.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
};

/**
 * In-store scale label `20 IIIII WWWWW C` (weight in grams): a GS1 restricted-circulation EAN-13
 * with the item's 5-digit code, the 5-digit weight and the check digit. The demo store uses one
 * code per produce item, so the same item always scans to the same product.
 */
export const scaleBarcode = (itemCode, grams) => {
  const body = `20${itemCode}${String(grams).padStart(5, '0')}`;
  return `${body}${gs1CheckDigit(body)}`;
};

/** 95 modules; guard bars marked so they can be drawn longer. */
export function ean13Modules(code) {
  if (!/^\d{13}$/.test(code) || gs1CheckDigit(code.slice(0, 12)) !== Number(code[12])) {
    throw new Error(`Invalid EAN-13 ${code}`);
  }
  const parity = PARITY[Number(code[0])];
  let left = '';
  for (let i = 1; i <= 6; i++) left += (parity[i - 1] === 'L' ? L : G)[Number(code[i])];
  let right = '';
  for (let i = 7; i <= 12; i++) right += R[Number(code[i])];
  const bits = `101${left}01010${right}101`;
  const guard = (i) => i < 3 || (i >= 45 && i < 50) || i >= 92;
  return [...bits].map((bit, i) => ({ on: bit === '1', guard: guard(i) }));
}
