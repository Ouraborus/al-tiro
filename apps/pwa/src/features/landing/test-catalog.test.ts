import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ean13Modules, gs1CheckDigit } from '../../../../../scripts/lib/ean13.mjs';
import {
  buildTestCatalog,
  catalogCodes,
  renderTestCatalogBarcodesModule,
} from '../../../../../scripts/lib/test-catalog.mjs';
import { TEST_CATALOG_BARCODES, catalogBarcodeSvg } from './test-catalog-barcodes.generated';
import {
  TEST_CATALOG,
  TEST_CATALOG_UNKNOWN_CODE,
  type TestCatalogProduct,
  type TestCatalogStore,
} from './test-catalog';

/**
 * The judges' catalog (#418) is a hand-curated window into the demo seed, not a copy that may
 * silently drift. The seed belongs to the API, so this test reads it from disk; the PWA source
 * and bundle never import it. Every barcode, name, aisle and centavo price is compared against
 * the seed, and the scale labels are recomputed with the same EAN-13 helper the printable sheet
 * and the inline SVG module use.
 *
 * It also guards the generated artifacts: the printable sheets (docs/demo/barcodes.html and
 * apps/pwa/public/codigos-demo.html), the inline SVG module, and the EAN-13 codes quoted in the
 * guide copy. `--check` catches any drift between the seed and the checked-in files.
 */

interface SeedUnitProduct {
  readonly id: string;
  readonly kind: 'unit';
  readonly name: string;
  readonly aisle: string;
  readonly barcode: string;
  readonly priceCentavos: number;
  readonly requiresCheck?: boolean;
}

interface SeedWeighedProduct {
  readonly id: string;
  readonly kind: 'weighed';
  readonly name: string;
  readonly aisle: string;
  readonly itemCode: string;
  readonly pricePerKgCentavos: number;
}

type SeedProduct = SeedUnitProduct | SeedWeighedProduct;
interface SeedCatalog {
  readonly products: readonly SeedProduct[];
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const SEED = JSON.parse(
  readFileSync(resolve(ROOT, 'apps/api/src/main/seed/demo-catalog.json'), 'utf8'),
) as SeedCatalog;
const units = SEED.products.filter((product): product is SeedUnitProduct => product.kind === 'unit');
const weighed = SEED.products.filter((product): product is SeedWeighedProduct => product.kind === 'weighed');
const seedById = new Map(SEED.products.map((product) => [product.id, product]));
const seedByBarcode = new Map(units.map((product) => [product.barcode, product]));

const GENERATED_MODULE = readFileSync(
  resolve(ROOT, 'apps/pwa/src/features/landing/test-catalog-barcodes.generated.ts'),
  'utf8',
);
const SHEET_PATHS = ['docs/demo/barcodes.html', 'apps/pwa/public/codigos-demo.html'];
const GUIDE_COPY = resolve(ROOT, 'apps/pwa/src/i18n/es-MX/test-guide.ts');
const GENERATORS = ['scripts/generate-barcode-sheet.mjs', 'scripts/generate-test-catalog-svgs.mjs'];

/** The $1 item, milk, yogurt, both requiresCheck products and produce 00042–00048, in order. */
const EXPECTED_IDS = [
  'test-1-peso',
  'off-7501055901425',
  'off-7501040095177',
  'off-7501020513295',
  'off-7501059224827',
  'produce-00042',
  'produce-00043',
  'produce-00044',
  'produce-00045',
  'produce-00046',
  'produce-00047',
  'produce-00048',
];
const EXPECTED_UNIT_BARCODES = [
  '7509990000012',
  '7501055901425',
  '7501040095177',
  '7501020513295',
  '7501059224827',
];
const EXPECTED_PRODUCE_CODES = ['00042', '00043', '00044', '00045', '00046', '00047', '00048'];
const EXPECTED_KATI_BARCODES = ['7509990000012', '7501055901425', '7501040095177'];
const EXPECTED_PROBES = [
  'test-item',
  'everyday',
  'everyday',
  'requires-check',
  'requires-check',
  'weighed',
  'weighed',
  'weighed',
  'weighed',
  'weighed',
  'weighed',
  'weighed',
];

/** Inline EAN-13 geometry, shared with scripts/lib/ean13-svg.mjs. */
const MODULE = 2;
const QUIET_LEFT = 11;
const QUIET_RIGHT = 7;
const WIDTH = 226;
const HEIGHT = 90;
const GUARD_HEIGHT = 70;
const DATA_HEIGHT = 62;

/** In-store scale label `20 IIIII WWWWW C` (grams), as in scripts/generate-barcode-sheet.mjs. */
const scaleCode = (itemCode: string, grams: number): string => {
  const body = `20${itemCode}${String(grams).padStart(5, '0')}`;
  return `${body}${gs1CheckDigit(body)}`;
};

/** Integer-centavo line total, as in scripts/generate-barcode-sheet.mjs (never float money). */
const lineTotalCentavos = (pricePerKgCentavos: number, grams: number): number =>
  Math.floor((pricePerKgCentavos * grams + 500) / 1000);

const codesOf = (product: TestCatalogProduct): string[] => {
  if (product.kind === 'unit') return product.barcode === null ? [] : [product.barcode];
  return product.labels.map((label) => label.code);
};

const CATALOG_CODES = TEST_CATALOG.flatMap(codesOf);

const isValidEan13 = (code: string): boolean => {
  if (!/^\d{13}$/.test(code)) return false;
  if (gs1CheckDigit(code.slice(0, 12)) !== Number(code[12])) return false;
  try {
    ean13Modules(code);
    return true;
  } catch {
    return false;
  }
};

interface Bar {
  readonly x: number;
  readonly width: number;
  readonly height: number;
}

interface Run {
  readonly start: number;
  readonly width: number;
  readonly height: number;
}

/** Bars read back from the generated `d` attribute (guards are the taller bars). */
const barsOf = (svg: string): Bar[] => {
  const d = /<path d="([^"]*)"/.exec(svg)?.[1] ?? '';
  return [...d.matchAll(/M(\d+) 4h(\d+)v(\d+)h-\2z/g)].map((match) => ({
    x: Number(match[1]),
    width: Number(match[2]),
    height: Number(match[3]),
  }));
};

/** Expected bar runs straight from the shared encoder, independent of the SVG generator. */
const runsOf = (code: string): Run[] => {
  const modules = ean13Modules(code);
  const runs: Run[] = [];
  let index = 0;
  while (index < modules.length) {
    const mod = modules[index];
    if (mod?.on !== true) {
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < modules.length && modules[end]?.on === true && modules[end]?.guard === mod.guard) {
      end += 1;
    }
    runs.push({ start: index, width: end - index, height: mod.guard ? GUARD_HEIGHT : DATA_HEIGHT });
    index = end;
  }
  return runs;
};

describe('test catalog (#418)', () => {
  it('lists exactly the expected 12 seed products in display order', () => {
    expect(TEST_CATALOG.map((product) => product.id)).toEqual(EXPECTED_IDS);

    const catalogUnits = TEST_CATALOG.filter((product) => product.kind === 'unit');
    expect(catalogUnits.map((product) => product.barcode)).toEqual(EXPECTED_UNIT_BARCODES);

    const catalogWeighed = TEST_CATALOG.filter((product) => product.kind === 'weighed');
    expect(catalogWeighed.map((product) => product.id)).toEqual(
      EXPECTED_PRODUCE_CODES.map((code) => `produce-${code}`),
    );
    // Every weighed product in the seed is in the catalog: none is left out.
    expect([...weighed.map((product) => product.itemCode)].sort()).toEqual(EXPECTED_PRODUCE_CODES);
    // Every requires-check product in the seed is in the catalog: the check path is always reachable.
    expect(
      units
        .filter((product) => product.requiresCheck === true)
        .map((product) => product.barcode)
        .sort(),
    ).toEqual(['7501020513295', '7501059224827']);
    // No duplicates: one row per product.
    expect(new Set(TEST_CATALOG.map((product) => product.id)).size).toBe(EXPECTED_IDS.length);
  });

  it('matches the seed name, aisle, barcode and centavo price for every row', () => {
    for (const row of TEST_CATALOG) {
      const fromSeed = seedById.get(row.id);
      expect(fromSeed, `row ${row.id} is not in the seed`).toBeDefined();
      if (!fromSeed) continue;

      expect(row.kind).toBe(fromSeed.kind);
      expect(row.name).toBe(fromSeed.name);
      expect(row.aisle).toBe(fromSeed.aisle);

      if (fromSeed.kind === 'unit') {
        expect(row.kind).toBe('unit');
        expect(row.barcode).toBe(fromSeed.barcode);
        expect(row.priceCentavos).toBe(fromSeed.priceCentavos);
        expect(row.pricePerKgCentavos).toBeNull();
        expect(row.labels).toEqual([]);
        expect(seedByBarcode.get(fromSeed.barcode)?.id).toBe(row.id);
        // The guide's "requires check" probe must be exactly the seed's requiresCheck flag.
        expect(row.probe === 'requires-check').toBe(fromSeed.requiresCheck === true);
      } else {
        expect(row.kind).toBe('weighed');
        expect(row.barcode).toBeNull();
        expect(row.priceCentavos).toBeNull();
        expect(row.pricePerKgCentavos).toBe(fromSeed.pricePerKgCentavos);
        expect(row.probe).toBe('weighed');
      }
    }
    // The catalog invents no barcode: every unit code is a seed unit barcode, and every scale
    // code embeds a seed weighed item code.
    const seedUnitCodes = new Set(units.map((product) => product.barcode));
    for (const code of CATALOG_CODES) {
      if (code.startsWith('20')) expect(EXPECTED_PRODUCE_CODES).toContain(code.slice(2, 7));
      else expect(seedUnitCodes.has(code)).toBe(true);
    }
  });

  it('derives both scale labels per produce item from the seed, with integer totals', () => {
    const rows = TEST_CATALOG.filter((product) => product.kind === 'weighed');
    expect(rows).toHaveLength(EXPECTED_PRODUCE_CODES.length);

    for (const row of rows) {
      const fromSeed = seedById.get(row.id);
      expect(fromSeed?.kind, `row ${row.id} is not a weighed seed product`).toBe('weighed');
      if (fromSeed?.kind !== 'weighed') continue;

      expect(row.labels.map((label) => label.grams)).toEqual([500, 1000]);
      for (const label of row.labels) {
        const expectedCode = scaleCode(fromSeed.itemCode, label.grams);
        expect(label.code, `${row.name} ${label.grams} g`).toBe(expectedCode);
        expect(isValidEan13(label.code)).toBe(true);
        expect(label.totalCentavos).toBe(lineTotalCentavos(fromSeed.pricePerKgCentavos, label.grams));
        expect(Number.isInteger(label.totalCentavos)).toBe(true);
      }
    }
  });

  it('assigns stores and probes as the guide promises', () => {
    const expectedStores: readonly (readonly TestCatalogStore[])[] = TEST_CATALOG.map((product) =>
      product.stores.includes('kati') ? ['demo', 'kati'] : ['demo'],
    );
    expect(TEST_CATALOG.map((product) => product.stores)).toEqual(expectedStores);
    for (const row of TEST_CATALOG) {
      expect(row.stores[0]).toBe('demo');
      expect(new Set(row.stores).size).toBe(row.stores.length);
    }

    // Only the $1 item (demo and kati), the milk and the yogurt work in Kati; everything else is
    // demo-only.
    expect(
      TEST_CATALOG.filter((product) => product.stores.includes('kati')).map((product) => product.barcode),
    ).toEqual(EXPECTED_KATI_BARCODES);
    expect(TEST_CATALOG.map((product) => product.probe)).toEqual(EXPECTED_PROBES);
    // The everyday rows are exactly the non-test, non-check, non-weighed rows.
    expect(
      TEST_CATALOG.filter((product) => product.probe === 'everyday').map((product) => product.barcode),
    ).toEqual(['7501055901425', '7501040095177']);
  });

  it('publishes 19 unique valid EAN-13 catalog codes', () => {
    expect(CATALOG_CODES).toHaveLength(19);
    expect(new Set(CATALOG_CODES).size).toBe(19);
    for (const code of CATALOG_CODES) expect(isValidEan13(code), code).toBe(true);
  });

  it('publishes an unknown code that is valid and absent from the seed and the sheet', () => {
    const code = TEST_CATALOG_UNKNOWN_CODE;
    expect(isValidEan13(code)).toBe(true);
    expect(code).toMatch(/^\d{13}$/);
    expect(gs1CheckDigit(code.slice(0, 12))).toBe(Number(code[12]));

    // Not a seed product barcode...
    expect(units.some((product) => product.barcode === code)).toBe(false);
    // ...not the catalog...
    expect(CATALOG_CODES).not.toContain(code);
    // ...and not any scale label the printable sheet can produce for the seed's produce items.
    const seedScaleCodes = new Set(
      weighed.flatMap((product) => [500, 1000].map((grams) => scaleCode(product.itemCode, grams))),
    );
    expect(seedScaleCodes.has(code)).toBe(false);
  });

  it('keeps the script-side catalog mirror equal to TEST_CATALOG', () => {
    // scripts/lib/test-catalog.mjs feeds the SVG generator; it must select the same 12 rows.
    expect(TEST_CATALOG).toEqual(buildTestCatalog(SEED));
    expect(catalogCodes(TEST_CATALOG)).toEqual(CATALOG_CODES);
  });

  it('keeps the generated inline SVG module in sync with the catalog', () => {
    expect(GENERATED_MODULE).toBe(renderTestCatalogBarcodesModule(TEST_CATALOG));
    expect(Object.keys(TEST_CATALOG_BARCODES).sort()).toEqual([...CATALOG_CODES].sort());
    expect(catalogCodes(TEST_CATALOG)).toEqual(CATALOG_CODES);
  });

  it('maps every catalog code to one inline SVG and the unknown code to nothing', () => {
    for (const code of CATALOG_CODES) {
      const svg = catalogBarcodeSvg(code);
      expect(svg, code).not.toBeNull();
      if (svg === null) continue;
      expect(svg).toBe(TEST_CATALOG_BARCODES[code]);
      expect(svg).toContain('class="landing__guide-barcode"');
      expect(svg).toContain(`data-code="${code}"`);
      expect(svg).toContain('aria-hidden="true"');
      expect(svg).toContain(`viewBox="0 0 ${WIDTH} ${HEIGHT}"`);
      expect(svg).toContain(`width="${WIDTH}" height="${HEIGHT}"`);
      expect(svg).toContain(`>${code}</text>`);
    }
    expect(catalogBarcodeSvg(TEST_CATALOG_UNKNOWN_CODE)).toBeNull();
    expect(catalogBarcodeSvg('0000000000000')).toBeNull();
  });

  it('draws each barcode with the shared encoder and keeps a scanning quiet zone', () => {
    for (const code of CATALOG_CODES) {
      const svg = catalogBarcodeSvg(code);
      if (svg === null) throw new Error(`missing generated barcode for ${code}`);

      const bars = barsOf(svg);
      const runs = runsOf(code);
      expect(
        bars.map(({ x, width, height }) => ({ x, width, height })),
        code,
      ).toEqual(
        runs.map((run) => ({
          x: (QUIET_LEFT + run.start) * MODULE,
          width: run.width * MODULE,
          height: run.height,
        })),
      );

      // Quiet zones: at least 11 modules on the left and 7 on the right inside the 226x90 viewBox,
      // so a phone can scan the inline SVG from a laptop screen. The last bar ends at module 106.
      const first = bars[0];
      const last = bars[bars.length - 1];
      expect(first, code).toBeDefined();
      expect(last, code).toBeDefined();
      if (!first || !last) continue;
      expect(first.x).toBeGreaterThanOrEqual(QUIET_LEFT * MODULE);
      expect(last.x + last.width).toBeLessThanOrEqual((QUIET_LEFT + 95) * MODULE);
      expect(WIDTH - (last.x + last.width)).toBeGreaterThanOrEqual(QUIET_RIGHT * MODULE);
      // White background behind the bars and the digits under them (readable by a human too).
      expect(svg).toContain(`<rect width="${WIDTH}" height="${HEIGHT}" fill="#ffffff"/>`);
      expect(svg).toContain(`<text x="8 35 49 63 77 91 105 129 143 157 171 185 199" y="84"`);
    }
  });

  it('keeps both printable sheets identical and in sync with the seed', () => {
    const [docsSheet, publicSheet] = SHEET_PATHS.map((path) => readFileSync(resolve(ROOT, path), 'utf8'));
    expect(publicSheet).toBe(docsSheet);
    const html = publicSheet ?? '';

    // Every seed product is on the sheet: one card per unit barcode, two scale labels per weighed.
    expect((html.match(/<article>/g) ?? []).length).toBe(units.length + weighed.length * 2);
    // The guide links to the sheet, so every catalog code must be scannable from it, and the
    // unknown code must not be.
    for (const code of CATALOG_CODES) expect(html).toContain(`aria-label="EAN-13 ${code}"`);
    expect(html).not.toContain(`aria-label="EAN-13 ${TEST_CATALOG_UNKNOWN_CODE}"`);
    // Scale labels exist for every weighed seed item, not only the seven in the guide.
    for (const product of weighed) {
      for (const grams of [500, 1000]) expect(html).toContain(scaleCode(product.itemCode, grams));
    }
  });

  it('passes both generators in --check mode', () => {
    for (const script of GENERATORS) {
      const result = spawnSync(process.execPath, [resolve(ROOT, script), '--check'], {
        cwd: ROOT,
        encoding: 'utf8',
      });
      expect(result.status, `${script} --check failed:\n${result.stderr}`).toBe(0);
    }
  });

  it('quotes only catalog or unknown EAN-13 codes in the guide copy', () => {
    const copy = readFileSync(GUIDE_COPY, 'utf8');
    const mentioned = [...new Set(copy.match(/(?<!\d)\d{13}(?!\d)/g) ?? [])].sort();
    const allowed = new Set([...CATALOG_CODES, TEST_CATALOG_UNKNOWN_CODE]);
    expect(mentioned.filter((code) => !allowed.has(code))).toEqual([]);
  });
});
