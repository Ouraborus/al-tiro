/**
 * Judges' test catalog for the landing "Guía de pruebas" section (#418).
 *
 * Every row mirrors a product in `apps/api/src/main/seed/demo-catalog.json` (the demo store's
 * seed): same id, name, aisle, barcode and integer-centavo price, in the order the guide presents
 * them. The seed is never imported here — it belongs to the API and must not ship in the PWA
 * bundle. `test-catalog.test.ts` reads the seed from disk and fails if any row drifts.
 *
 * Weighed rows carry the two scale labels the guide walks through: the EAN-13 code for 500 g and
 * for 1 kg (`20` + 5-digit item code + 5-digit grams + GS1 check digit) and the integer-centavo
 * line total the sheet computes: `floor((pricePerKgCentavos * grams + 500) / 1000)`. Both are
 * recomputed from the seed in the test with `scripts/lib/ean13.mjs`, never trusted by hand.
 */
export type TestCatalogStore = 'demo' | 'kati';

/** What the guide says the row is for: the $1 item, everyday shopping, a check, or the scale. */
export type TestCatalogProbe = 'test-item' | 'everyday' | 'requires-check' | 'weighed';

export interface TestCatalogScaleLabel {
  readonly grams: 500 | 1000;
  readonly code: string;
  readonly totalCentavos: number;
}

export interface TestCatalogProduct {
  readonly id: string;
  readonly kind: 'unit' | 'weighed';
  readonly name: string;
  readonly aisle: string;
  readonly barcode: string | null;
  readonly priceCentavos: number | null;
  readonly pricePerKgCentavos: number | null;
  readonly labels: readonly TestCatalogScaleLabel[];
  readonly stores: readonly TestCatalogStore[];
  readonly probe: TestCatalogProbe;
}

/** Display order: $1 item, milk, yogurt, the two requires-check products, produce 00042–00048. */
export const TEST_CATALOG: readonly TestCatalogProduct[] = [
  {
    id: 'test-1-peso',
    kind: 'unit',
    name: 'Artículo de prueba ($1)',
    aisle: 'Pruebas',
    barcode: '7509990000012',
    priceCentavos: 100,
    pricePerKgCentavos: null,
    labels: [],
    stores: ['demo', 'kati'],
    probe: 'test-item',
  },
  {
    id: 'off-7501055901425',
    kind: 'unit',
    name: 'Leche deslactosada alpura 1 L',
    aisle: 'Lácteos',
    barcode: '7501055901425',
    priceCentavos: 2850,
    pricePerKgCentavos: null,
    labels: [],
    stores: ['demo', 'kati'],
    probe: 'everyday',
  },
  {
    id: 'off-7501040095177',
    kind: 'unit',
    name: 'Yogurt Griego sin azúcar añadida Yoplait 1kg',
    aisle: 'Lácteos',
    barcode: '7501040095177',
    priceCentavos: 2000,
    pricePerKgCentavos: null,
    labels: [],
    stores: ['demo', 'kati'],
    probe: 'everyday',
  },
  {
    id: 'off-7501020513295',
    kind: 'unit',
    name: 'Queso Cottage Lala 350 g',
    aisle: 'Lácteos',
    barcode: '7501020513295',
    priceCentavos: 6000,
    pricePerKgCentavos: null,
    labels: [],
    stores: ['demo'],
    probe: 'requires-check',
  },
  {
    id: 'off-7501059224827',
    kind: 'unit',
    name: 'Café 100% puro soluble Nescafé clásico 200g',
    aisle: 'Abarrotes',
    barcode: '7501059224827',
    priceCentavos: 7700,
    pricePerKgCentavos: null,
    labels: [],
    stores: ['demo'],
    probe: 'requires-check',
  },
  {
    id: 'produce-00042',
    kind: 'weighed',
    name: 'Jitomate saladet',
    aisle: 'Frutas y verduras',
    barcode: null,
    priceCentavos: null,
    pricePerKgCentavos: 3290,
    labels: [
      { grams: 500, code: '2000042005009', totalCentavos: 1645 },
      { grams: 1000, code: '2000042010003', totalCentavos: 3290 },
    ],
    stores: ['demo'],
    probe: 'weighed',
  },
  {
    id: 'produce-00043',
    kind: 'weighed',
    name: 'Plátano tabasco',
    aisle: 'Frutas y verduras',
    barcode: null,
    priceCentavos: null,
    pricePerKgCentavos: 2490,
    labels: [
      { grams: 500, code: '2000043005008', totalCentavos: 1245 },
      { grams: 1000, code: '2000043010002', totalCentavos: 2490 },
    ],
    stores: ['demo'],
    probe: 'weighed',
  },
  {
    id: 'produce-00044',
    kind: 'weighed',
    name: 'Papa blanca',
    aisle: 'Frutas y verduras',
    barcode: null,
    priceCentavos: null,
    pricePerKgCentavos: 2990,
    labels: [
      { grams: 500, code: '2000044005007', totalCentavos: 1495 },
      { grams: 1000, code: '2000044010001', totalCentavos: 2990 },
    ],
    stores: ['demo'],
    probe: 'weighed',
  },
  {
    id: 'produce-00045',
    kind: 'weighed',
    name: 'Cebolla blanca',
    aisle: 'Frutas y verduras',
    barcode: null,
    priceCentavos: null,
    pricePerKgCentavos: 2790,
    labels: [
      { grams: 500, code: '2000045005006', totalCentavos: 1395 },
      { grams: 1000, code: '2000045010000', totalCentavos: 2790 },
    ],
    stores: ['demo'],
    probe: 'weighed',
  },
  {
    id: 'produce-00046',
    kind: 'weighed',
    name: 'Aguacate hass',
    aisle: 'Frutas y verduras',
    barcode: null,
    priceCentavos: null,
    pricePerKgCentavos: 6990,
    labels: [
      { grams: 500, code: '2000046005005', totalCentavos: 3495 },
      { grams: 1000, code: '2000046010009', totalCentavos: 6990 },
    ],
    stores: ['demo'],
    probe: 'weighed',
  },
  {
    id: 'produce-00047',
    kind: 'weighed',
    name: 'Limón sin semilla',
    aisle: 'Frutas y verduras',
    barcode: null,
    priceCentavos: null,
    pricePerKgCentavos: 3990,
    labels: [
      { grams: 500, code: '2000047005004', totalCentavos: 1995 },
      { grams: 1000, code: '2000047010008', totalCentavos: 3990 },
    ],
    stores: ['demo'],
    probe: 'weighed',
  },
  {
    id: 'produce-00048',
    kind: 'weighed',
    name: 'Manzana roja',
    aisle: 'Frutas y verduras',
    barcode: null,
    priceCentavos: null,
    pricePerKgCentavos: 5490,
    labels: [
      { grams: 500, code: '2000048005003', totalCentavos: 2745 },
      { grams: 1000, code: '2000048010007', totalCentavos: 5490 },
    ],
    stores: ['demo'],
    probe: 'weighed',
  },
];

/**
 * A syntactically valid EAN-13 (GS1 check digit) that is not in the demo seed, for the "producto
 * no encontrado" path of the guide. Its prefix matches the synthetic $1 test item family so nobody
 * mistakes it for a real product.
 */
export const TEST_CATALOG_UNKNOWN_CODE = '7500000000008';
