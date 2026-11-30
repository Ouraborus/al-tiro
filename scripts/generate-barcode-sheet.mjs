// Printable sheet with the demo catalog barcodes, for testing the scanner (test data only).
//
//   node scripts/generate-barcode-sheet.mjs
//
// Reads apps/api/src/main/seed/demo-catalog.json and writes docs/demo/barcodes.html.
// Open it in a browser and print it, or show it on a second screen and scan with the PWA.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(readFileSync(resolve(root, 'apps/api/src/main/seed/demo-catalog.json'), 'utf8'));
const OUTPUT = resolve(root, 'docs/demo/barcodes.html');

// ---- EAN-13 encoding (GS1 General Specifications, section 5.2) ----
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

const gs1CheckDigit = (digits) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++)
    sum += Number(digits[digits.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
};

/** 95 modules; guard bars marked so they can be drawn longer. */
function ean13Modules(code) {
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

function ean13Svg(code) {
  const m = 2; // px per module
  const quiet = 11;
  const width = (95 + quiet + 7) * m;
  const bars = ean13Modules(code)
    .map((mod, i) =>
      mod.on ? `<rect x="${(quiet + i) * m}" y="4" width="${m}" height="${mod.guard ? 70 : 62}"/>` : '',
    )
    .join('');
  const digit = (x, d) => `<text x="${x}" y="84">${d}</text>`;
  const text =
    digit(4 * m, code[0]) +
    [...code.slice(1, 7)].map((d, i) => digit((quiet + 3 + i * 7 + 3.5) * m, d)).join('') +
    [...code.slice(7)].map((d, i) => digit((quiet + 50 + i * 7 + 3.5) * m, d)).join('');
  return `<svg viewBox="0 0 ${width} 90" width="${width}" height="90" role="img" aria-label="EAN-13 ${code}">${bars}${text}</svg>`;
}

/** In-store scale label `20 IIIII WWWWW C` (weight in grams). */
const scaleLabel = (itemCode, grams) => {
  const body = `20${itemCode}${String(grams).padStart(5, '0')}`;
  return `${body}${gs1CheckDigit(body)}`;
};

const money = (centavos) => `$${(centavos / 100).toLocaleString('es-MX', { minimumFractionDigits: 2 })}`;
const escape = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const cards = [];
for (const p of catalog.products) {
  if (p.kind === 'unit') {
    cards.push({ title: p.name, detail: money(p.priceCentavos), code: p.barcode });
  } else {
    for (const grams of [500, 1000]) {
      const total = Math.floor((p.pricePerKgCentavos * grams + 500) / 1000);
      cards.push({
        title: `${p.name} · ${grams >= 1000 ? `${grams / 1000} kg` : `${grams} g`}`,
        detail: `Etiqueta de báscula · ${money(p.pricePerKgCentavos)}/kg → ${money(total)}`,
        code: scaleLabel(p.itemCode, grams),
      });
    }
  }
}

const html = `<!doctype html>
<html lang="es-MX">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Al Tiro · Códigos de prueba de la tienda demo</title>
<style>
  :root { color-scheme: light; font-family: system-ui, sans-serif; }
  body { margin: 24px; color: #111; }
  header { margin-bottom: 16px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  p { margin: 4px 0; font-size: 13px; color: #444; }
  main { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
  article { border: 1px solid #ddd; border-radius: 8px; padding: 10px; break-inside: avoid; }
  h2 { font-size: 13px; margin: 0 0 2px; font-weight: 600; }
  .detail { font-size: 12px; color: #555; margin-bottom: 6px; }
  svg { display: block; max-width: 100%; height: auto; }
  svg rect { fill: #000; }
  svg text { font: 14px ui-monospace, monospace; text-anchor: middle; fill: #000; }
  footer { margin-top: 20px; font-size: 11px; color: #666; }
  @media print { body { margin: 8mm; } article { border-color: #bbb; } }
</style>
</head>
<body>
<header>
  <h1>Códigos de prueba · Súper Al Tiro Demo</h1>
  <p><strong>Solo para pruebas.</strong> Inventario ficticio de la tienda demo (código de entrada: <code>demo</code>). Las tiendas reales cargan su propio inventario.</p>
  <p>${cards.length} códigos · Precios de demostración, no son precios reales de ninguna tienda.</p>
</header>
<main>
${cards
  .map(
    (c) =>
      `<article><h2>${escape(c.title)}</h2><div class="detail">${escape(c.detail)}</div>${ean13Svg(c.code)}</article>`,
  )
  .join('\n')}
</main>
<footer>Nombres y códigos de barras: © colaboradores de Open Food Facts, Open Database License (ODbL) 1.0 — https://world.openfoodfacts.org. Generado por scripts/generate-barcode-sheet.mjs.</footer>
</body>
</html>
`;

mkdirSync(dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, html);
console.log(`Wrote ${cards.length} barcodes to ${OUTPUT}`);
