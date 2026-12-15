import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Facts and locators for the landing "Guía de pruebas" section (`/#pruebas`, #418). E2E specs
 * never import the PWA source, so the catalog and path copy below mirror
 * `apps/pwa/src/features/landing/test-catalog.ts` and `apps/pwa/src/i18n/es-MX/test-guide.ts`
 * (the catalog unit test checks the former against the API's demo seed). Any drift between the
 * guide and these expectations fails the browser suite, on purpose.
 */

export const GUIDE_TITLE = 'Guía de pruebas';
export const GUIDE_NEEDS_TITLE = 'Qué necesitas';
export const GUIDE_TROUBLE_TITLE = 'Si algo no sale';
export const SHEET_HREF = '/codigos-demo.html';
export const UNKNOWN_CODE = '7500000000008';
export const UNKNOWN_PRODUCT = 'Código que no existe';

/** The six paths, in the order the guide renders them, with their step counts. */
export interface GuidePath {
  readonly id: string;
  readonly title: string;
  readonly meta: string;
  readonly summary: string;
  readonly steps: number;
}

export const GUIDE_PATHS: readonly GuidePath[] = [
  {
    id: 'camino-1',
    title: 'Camino 1 · Sin dinero',
    meta: 'Tienda demo · ≈3 min',
    summary: 'Escanea dos productos, paga con el banco simulado y llega al comprobante.',
    steps: 5,
  },
  {
    id: 'camino-2',
    title: 'Camino 2 · Cobro real',
    meta: 'Tienda Kati · ≈4 min',
    summary: 'Paga con CoDi real desde la app de tu banco y espera la confirmación.',
    steps: 5,
  },
  {
    id: 'camino-3',
    title: 'Camino 3 · Productos por peso',
    meta: 'Tienda demo · ≈2 min',
    summary: 'Escanea etiquetas de báscula y mira el peso y el precio por kilo en el carrito.',
    steps: 3,
  },
  {
    id: 'camino-4',
    title: 'Camino 4 · Revisión de salida',
    meta: 'Cuenta de revisor · ≈3 min',
    summary: 'Verifica un comprobante de la tienda demo y provoca los avisos de la salida.',
    steps: 3,
  },
  {
    id: 'camino-5',
    title: 'Camino 5 · Tu propia tienda',
    meta: 'Cuenta de vendedor · ≈6 min',
    summary: 'Crea una tienda, carga un producto, agrega a tu revisor y vende en modo simulado.',
    steps: 7,
  },
  {
    id: 'camino-6',
    title: 'Camino 6 · Vista de plataforma',
    meta: 'Cuenta de administración · ≈1 min',
    summary: 'Mira las tiendas, las ventas y las cuentas desde la vista de administración.',
    steps: 2,
  },
];

/** A catalog row of the guide: its product name and every code it shows. */
export interface GuideProduct {
  readonly name: string;
  readonly codes: readonly string[];
}

/** The 12 curated products (5 unit barcodes + 7 weighed products with 500 g and 1 kg labels). */
export const GUIDE_PRODUCTS: readonly GuideProduct[] = [
  { name: 'Artículo de prueba ($1)', codes: ['7509990000012'] },
  { name: 'Leche deslactosada alpura 1 L', codes: ['7501055901425'] },
  { name: 'Yogurt Griego sin azúcar añadida Yoplait 1kg', codes: ['7501040095177'] },
  { name: 'Queso Cottage Lala 350 g', codes: ['7501020513295'] },
  { name: 'Café 100% puro soluble Nescafé clásico 200g', codes: ['7501059224827'] },
  { name: 'Jitomate saladet', codes: ['2000042005009', '2000042010003'] },
  { name: 'Plátano tabasco', codes: ['2000043005008', '2000043010002'] },
  { name: 'Papa blanca', codes: ['2000044005007', '2000044010001'] },
  { name: 'Cebolla blanca', codes: ['2000045005006', '2000045010000'] },
  { name: 'Aguacate hass', codes: ['2000046005005', '2000046010009'] },
  { name: 'Limón sin semilla', codes: ['2000047005004', '2000047010008'] },
  { name: 'Manzana roja', codes: ['2000048005003', '2000048010007'] },
];

/** Every product code the guide must show, in catalog order (19 codes). */
export const GUIDE_CODES: readonly string[] = GUIDE_PRODUCTS.flatMap((product) => product.codes);

/** The section as a whole: the hero link points here and the guide's nav anchors live inside it. */
export const guideSection = (page: Page): Locator =>
  page.locator('section#pruebas.landing__section.landing__guide');

/** The guide's own h2, also the focus target when the page is opened directly at `/#pruebas`. */
export const guideHeading = (page: Page): Locator =>
  page.getByRole('heading', { level: 2, name: GUIDE_TITLE });

/** The quiet third hero action (#418): native hash scroll, so the router must not intercept it. */
export const heroGuideLink = (page: Page): Locator =>
  page.locator('.landing__hero-actions a.landing__guide-link');

/** One catalog row by its product name (the row's `th` text). */
export const guideRow = (page: Page, name: string): Locator =>
  guideSection(page).locator('tr.landing__guide-row', { hasText: name });

/**
 * Asserts the catalog table: 12 product rows plus the synthetic unknown-code row, every code
 * present exactly once as an `at-copy-value` widget and (except the unknown code) once as an
 * inline EAN-13 SVG. Visibility of the SVGs is responsive and asserted by each project's spec.
 */
export const expectGuideCatalog = async (page: Page): Promise<void> => {
  const section = guideSection(page);
  const table = section.locator('table.landing__guide-table');
  await expect(table).toBeVisible();

  // Column headers: the table reads as a table, not as a grid of divs.
  const headers = table.locator('thead th');
  await expect(headers).toHaveCount(6);
  expect(await headers.allTextContents()).toEqual([
    'Producto',
    'Código',
    'Precio',
    'Pasillo',
    'Tienda',
    'Para probar',
  ]);

  // 12 products + 1 unknown-code row.
  await expect(table.locator('tbody tr.landing__guide-row')).toHaveCount(GUIDE_PRODUCTS.length + 1);
  await expect(table.locator('tr.landing__guide-row--unknown')).toHaveCount(1);

  for (const product of GUIDE_PRODUCTS) {
    const row = guideRow(page, product.name);
    await expect(row, `exactly one catalog row for ${product.name}`).toHaveCount(1);
    for (const code of product.codes) {
      await expect(row.locator(`at-copy-value[value="${code}"]`), `copy widget for ${code}`).toHaveCount(1);
      await expect(
        row.locator(`svg.landing__guide-barcode[data-code="${code}"]`),
        `inline barcode for ${code}`,
      ).toHaveCount(1);
    }
  }

  // The two requires-check rows carry the visible "Revisión" badge that Camino 4 points at.
  const badges = table.locator('.landing__guide-badge');
  await expect(badges).toHaveCount(2);
  await expect(badges).toHaveText(['Revisión', 'Revisión']);
  for (const name of ['Queso Cottage Lala 350 g', 'Café 100% puro soluble Nescafé clásico 200g']) {
    await expect(guideRow(page, name).locator('.landing__guide-badge')).toHaveText('Revisión');
  }

  // The unknown row carries the copyable code and the "no encontrado" probe, but no barcode.
  const unknown = table.locator('tr.landing__guide-row--unknown');
  await expect(unknown).toContainText(UNKNOWN_PRODUCT);
  await expect(unknown.locator(`at-copy-value[value="${UNKNOWN_CODE}"]`)).toHaveCount(1);
  await expect(unknown.locator('svg.landing__guide-barcode')).toHaveCount(0);
  await expect(unknown).toContainText('No encontramos este producto');

  // Nothing extra, nothing missing: 19 product codes + the unknown code as copy widgets, and 19
  // inline barcodes.
  await expect(table.locator('at-copy-value')).toHaveCount(GUIDE_CODES.length + 1);
  await expect(table.locator('svg.landing__guide-barcode')).toHaveCount(GUIDE_CODES.length);

  // Price, aisle and store columns carry real data, not placeholders.
  await expect(guideRow(page, 'Artículo de prueba ($1)').locator('.landing__guide-price-main')).toHaveText(
    '$1.00',
  );
  const jitomate = guideRow(page, 'Jitomate saladet');
  await expect(jitomate.locator('.landing__guide-price-main')).toHaveText('$32.90/kg');
  await expect(jitomate.locator('.landing__guide-weight')).toHaveText(['500 g', '1 kg']);
  await expect(jitomate.locator('.landing__guide-price-total')).toHaveText(['500 g: $16.45', '1 kg: $32.90']);
  await expect(jitomate.locator('.landing__guide-aisle')).toHaveText('Frutas y verduras');
  await expect(jitomate.locator('.landing__guide-store-chip')).toHaveText(['demo']);
  await expect(
    guideRow(page, 'Leche deslactosada alpura 1 L').locator('.landing__guide-store-chip'),
  ).toHaveText(['demo', 'kati']);
};
