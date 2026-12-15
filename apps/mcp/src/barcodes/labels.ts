import { Money } from '@al-tiro/domain';
import { isValidEan13 } from './ean13.js';

export interface Label {
  readonly name: string;
  readonly priceCentavos: number;
  readonly code: string;
}

const L_CODES = [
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
] as const;

const G_CODES = [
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
] as const;

const R_CODES = L_CODES.map((bits) =>
  [...bits].map((bit) => (bit === '0' ? '1' : '0')).join(''),
) as readonly string[];

const PARITY_PATTERNS = [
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
] as const;

const MODULE_COUNT = 95;
const GUARD_MODULES = new Set([0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94]);

const PAGE_WIDTH_MM = 210;
const PAGE_HEIGHT_MM = 297;
const PAGE_MARGIN_MM = 10;
const COLUMNS = 2;
const GRID_GAP_MM = 4;
const LABEL_WIDTH_MM = (PAGE_WIDTH_MM - PAGE_MARGIN_MM * 2 - GRID_GAP_MM * (COLUMNS - 1)) / COLUMNS;
const LABEL_HEIGHT_MM = 66;

const MODULE_WIDTH_MM = 0.6;
const QUIET_LEFT_MODULES = 11;
const QUIET_RIGHT_MODULES = 7;
const BARCODE_LAYOUT_WIDTH_MM = (QUIET_LEFT_MODULES + MODULE_COUNT + QUIET_RIGHT_MODULES) * MODULE_WIDTH_MM;
const BARCODE_OFFSET_X_MM = (LABEL_WIDTH_MM - BARCODE_LAYOUT_WIDTH_MM) / 2;
const BARCODE_OFFSET_Y_MM = 21;
const DATA_BAR_HEIGHT_MM = 22;
const GUARD_BAR_HEIGHT_MM = 26;
const DIGITS_BASELINE_MM = 32;

interface Ean13Module {
  readonly on: boolean;
  readonly guard: boolean;
}

function encodingFor(table: readonly string[], digit: number): string {
  const encoding = table[digit];
  if (encoding === undefined) throw new RangeError(`Invalid EAN-13 digit ${digit}`);
  return encoding;
}

function digitAt(code: string, index: number): number {
  const digit = Number(code[index]);
  if (!Number.isInteger(digit)) throw new RangeError('Unexpected EAN-13 digit');
  return digit;
}

function ean13Modules(code: string): Ean13Module[] {
  if (!isValidEan13(code)) throw new Error(`Invalid EAN-13 code: ${code}`);
  const parity = PARITY_PATTERNS[digitAt(code, 0)];
  if (parity === undefined) throw new RangeError('Invalid EAN-13 parity');

  let left = '';
  for (let index = 1; index <= 6; index += 1) {
    const digit = digitAt(code, index);
    const family = parity[index - 1] === 'L' ? L_CODES : G_CODES;
    left += encodingFor(family, digit);
  }
  let right = '';
  for (let index = 7; index <= 12; index += 1) {
    right += encodingFor(R_CODES, digitAt(code, index));
  }

  const bits = `101${left}01010${right}101`;
  return [...bits].map((bit, index) => ({ on: bit === '1', guard: GUARD_MODULES.has(index) }));
}

function formatMm(value: number): string {
  return String(Number(value.toPrecision(4)));
}

function escapeXml(value: string): string {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  };
  return value.replace(/[&<>"']/g, (character) => entities[character] ?? character);
}

function renderLabel(label: Label, x: number, y: number): string {
  const price = `$${Money.of(label.priceCentavos).toDecimal()}`;
  const modules = ean13Modules(label.code);
  const bars = modules
    .map((module, index) => {
      if (!module.on) return '';
      const barX = BARCODE_OFFSET_X_MM + (QUIET_LEFT_MODULES + index) * MODULE_WIDTH_MM;
      const height = module.guard ? GUARD_BAR_HEIGHT_MM : DATA_BAR_HEIGHT_MM;
      const className = module.guard ? 'bar guard' : 'bar';
      return `<rect class="${className}" data-module="${index}" x="${formatMm(barX)}" y="0" width="${formatMm(MODULE_WIDTH_MM)}" height="${formatMm(height)}" fill="#000"/>`;
    })
    .join('');
  const nameLength =
    [...label.name].length > 28
      ? ` textLength="${formatMm(LABEL_WIDTH_MM - 8)}" lengthAdjust="spacingAndGlyphs"`
      : '';
  const centerX = formatMm(LABEL_WIDTH_MM / 2);

  return [
    `<g class="label" transform="translate(${formatMm(x)} ${formatMm(y)})">`,
    `<text class="name" x="${centerX}" y="9" text-anchor="middle" font-family="sans-serif" font-size="3.2"${nameLength}>${escapeXml(label.name)}</text>`,
    `<text class="price" x="${centerX}" y="16" text-anchor="middle" font-family="sans-serif" font-size="4.2" font-weight="700">${escapeXml(price)}</text>`,
    `<g class="barcode" data-code="${label.code}" transform="translate(${formatMm(BARCODE_OFFSET_X_MM)} ${formatMm(BARCODE_OFFSET_Y_MM)})">`,
    bars,
    `<text class="digits" x="${formatMm(BARCODE_LAYOUT_WIDTH_MM / 2)}" y="${formatMm(DIGITS_BASELINE_MM)}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="4" letter-spacing="0.6">${label.code}</text>`,
    '</g>',
    '</g>',
  ].join('');
}

/** Renders a printable A4 SVG label sheet with EAN-13 barcodes, names and Money prices. */
export function renderLabelSheetSvg(labels: readonly Label[]): string {
  const rows = Math.ceil(labels.length / COLUMNS);
  const usedHeight = PAGE_MARGIN_MM * 2 + rows * LABEL_HEIGHT_MM + Math.max(0, rows - 1) * GRID_GAP_MM;
  const sheetHeight = Math.max(PAGE_HEIGHT_MM, usedHeight);
  const content = labels
    .map((label, index) => {
      const column = index % COLUMNS;
      const row = Math.floor(index / COLUMNS);
      const x = PAGE_MARGIN_MM + column * (LABEL_WIDTH_MM + GRID_GAP_MM);
      const y = PAGE_MARGIN_MM + row * (LABEL_HEIGHT_MM + GRID_GAP_MM);
      return renderLabel(label, x, y);
    })
    .join('\n');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${formatMm(PAGE_WIDTH_MM)}mm" height="${formatMm(sheetHeight)}mm" viewBox="0 0 ${formatMm(PAGE_WIDTH_MM)} ${formatMm(sheetHeight)}" role="img" aria-label="EAN-13 label sheet">`,
    content,
    '</svg>',
    '',
  ].join('\n');
}
