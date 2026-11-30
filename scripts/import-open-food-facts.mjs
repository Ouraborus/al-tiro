// Builds the demo store catalog from Open Food Facts (https://world.openfoodfacts.org).
//
//   node scripts/import-open-food-facts.mjs
//
// Writes apps/api/src/main/seed/demo-catalog.json, which is committed: the app never calls
// Open Food Facts at runtime. Product data © Open Food Facts contributors, ODbL 1.0
// (database) / DbCL 1.0 (contents). Prices are NOT from Open Food Facts: they are demo
// assumptions per category, labelled as such in the output.
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUTPUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../apps/api/src/main/seed/demo-catalog.json',
);
const SEARCH = 'https://search.openfoodfacts.org/search';
const USER_AGENT = 'AlTiro-Hackathon/0.1 (https://github.com/Ouraborus/al-tiro)';
const PER_CATEGORY = 3;

/** Everyday grocery categories (no alcohol, tobacco or pharmacy: hackathon rules) and assumed prices. */
const CATEGORIES = [
  ['en:milks', 'Lácteos', 2_890],
  ['en:yogurts', 'Lácteos', 1_890],
  ['en:cheeses', 'Lácteos', 5_990],
  ['en:eggs', 'Huevo', 5_490],
  ['en:breads', 'Panadería', 4_590],
  ['en:tortillas', 'Tortillería', 2_290],
  ['en:rices', 'Abarrotes', 3_490],
  ['en:common-beans', 'Abarrotes', 3_290],
  ['en:pastas', 'Abarrotes', 1_690],
  ['en:vegetable-oils', 'Abarrotes', 4_890],
  ['en:sugars', 'Abarrotes', 3_190],
  ['en:coffees', 'Abarrotes', 7_990],
  ['en:breakfast-cereals', 'Abarrotes', 5_490],
  ['en:canned-tunas', 'Enlatados', 2_290],
  ['en:mayonnaises', 'Enlatados', 3_990],
  ['en:biscuits', 'Botanas y galletas', 2_490],
  ['en:crisps', 'Botanas y galletas', 2_190],
  ['en:waters', 'Bebidas', 1_290],
  ['en:sodas', 'Bebidas', 1_890],
];

/** Weighed produce sold at the packing area (not in Open Food Facts). Prices per kg are assumptions. */
const PRODUCE = [
  ['00042', 'Jitomate saladet', 3_290],
  ['00043', 'Plátano tabasco', 2_490],
  ['00044', 'Papa blanca', 2_990],
  ['00045', 'Cebolla blanca', 2_790],
  ['00046', 'Aguacate hass', 6_990],
  ['00047', 'Limón sin semilla', 3_990],
  ['00048', 'Manzana roja', 5_490],
];

const gs1CheckDigit = (digits) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const d = Number(digits[digits.length - 1 - i]);
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
};
/** Valid EAN-13 registered with GS1 Mexico (prefix 750): products a Mexican store actually sells. */
const validMexicanEan13 = (code) =>
  /^750\d{10}$/.test(code) && gs1CheckDigit(code.slice(0, 12)) === Number(code[12]);

/** Retailers' private labels are excluded: the demo store must not look like a real retailer. */
const PRIVATE_LABELS = [
  'aurrera',
  'great value',
  "member's mark",
  'kirkland',
  'carrefour',
  'soriana',
  'chedraui',
  'la comer',
  'sumesa',
  'oxxo',
  '7-eleven',
  'walmart',
  'tiendas 3b',
  'neto',
  'waldo',
];

/** Deterministic ±15% variation per barcode, rounded to 50 centavos, so prices look natural. */
const demoPrice = (base, code) => {
  const hash = [...code].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1_000, 7);
  const factor = 0.85 + (hash / 1_000) * 0.3;
  return Math.max(500, Math.round((base * factor) / 50) * 50);
};

const clean = (text) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const brandOf = (brands) => {
  const first = Array.isArray(brands) ? brands[0] : String(brands ?? '').split(',')[0];
  return clean(
    String(first ?? '')
      .replace(/^xx:/, '')
      .replace(/-/g, ' '),
  );
};
const capitalize = (text) => text.charAt(0).toLocaleUpperCase('es-MX') + text.slice(1);
/** "LECHE ENTERA" → "Leche Entera"; leaves mixed-case names untouched. Unicode-aware (ñ, á, ...). */
const tidy = (text) =>
  text === text.toLocaleUpperCase('es-MX')
    ? text
        .toLocaleLowerCase('es-MX')
        .replace(/(^|[\s(])(\p{L})/gu, (_m, sep, c) => sep + c.toLocaleUpperCase('es-MX'))
    : text;

async function search(category) {
  const url = new URL(SEARCH);
  url.searchParams.set('q', `categories:"${category}" AND countries:"en:mexico"`);
  url.searchParams.set('page_size', '60');
  url.searchParams.set('sort_by', '-unique_scans_n');
  url.searchParams.set('fields', 'code,product_name,product_name_es,brands,quantity');
  const res = await fetch(url, { headers: { 'user-agent': USER_AGENT } });
  if (!res.ok) throw new Error(`${category}: HTTP ${res.status}`);
  return (await res.json()).hits ?? [];
}

const products = [];
const seenCodes = new Set();
for (const [category, aisle, basePrice] of CATEGORIES) {
  const hits = await search(category);
  const brands = new Set();
  let taken = 0;
  for (const hit of hits) {
    if (taken === PER_CATEGORY) break;
    const code = clean(hit.code);
    const name = clean(hit.product_name_es || hit.product_name);
    const brand = brandOf(hit.brands);
    const quantity = clean(hit.quantity);
    if (!validMexicanEan13(code) || seenCodes.has(code) || !name || name.length > 45 || !quantity) continue;
    const lowerBrand = brand.toLowerCase();
    if (PRIVATE_LABELS.some((label) => lowerBrand.includes(label) || name.toLowerCase().includes(label)))
      continue;
    if (brand && brands.has(lowerBrand)) continue; // variety: one product per brand per category
    brands.add(lowerBrand);
    seenCodes.add(code);
    taken += 1;
    products.push({
      id: `off-${code}`,
      kind: 'unit',
      name: capitalize(
        tidy(
          [
            name,
            brand && brand.length <= 20 && !name.toLowerCase().includes(lowerBrand) ? brand : '',
            name.includes(quantity.match(/\d+/)?.[0] ?? '\u0000') ? '' : quantity,
          ]
            .filter(Boolean)
            .join(' '),
        ),
      ),
      barcode: code,
      priceCentavos: demoPrice(basePrice, code),
      aisle,
      source: `https://world.openfoodfacts.org/product/${code}`,
    });
  }
  console.log(`${category}: ${taken}`);
  await new Promise((r) => setTimeout(r, 400)); // be gentle with the public API
}

for (const [itemCode, name, pricePerKgCentavos] of PRODUCE) {
  products.push({
    id: `produce-${itemCode}`,
    kind: 'weighed',
    name,
    itemCode,
    pricePerKgCentavos,
    aisle: 'Frutas y verduras',
  });
}

const catalog = {
  description:
    'Demo catalog for the fictional store "Súper Al Tiro Demo". Generated by scripts/import-open-food-facts.mjs.',
  generatedAt: new Date().toISOString(),
  license: {
    data: 'Product names and barcodes © Open Food Facts contributors — Open Database License (ODbL) 1.0, contents under DbCL 1.0. https://world.openfoodfacts.org',
    prices: 'Demo assumptions per category. Not real prices of any retailer.',
  },
  products,
};
writeFileSync(OUTPUT, `${JSON.stringify(catalog, null, 2)}\n`);
console.log(`Wrote ${products.length} products to ${OUTPUT}`);
