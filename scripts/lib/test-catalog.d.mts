/** Types for test-catalog.mjs (used from TypeScript by the PWA catalog drift test). */
export interface SeedUnitProduct {
  readonly id: string;
  readonly kind: 'unit';
  readonly name: string;
  readonly aisle: string;
  readonly barcode: string;
  readonly priceCentavos: number;
  readonly requiresCheck?: boolean;
}

export interface SeedWeighedProduct {
  readonly id: string;
  readonly kind: 'weighed';
  readonly name: string;
  readonly aisle: string;
  readonly itemCode: string;
  readonly pricePerKgCentavos: number;
}

export type SeedProduct = SeedUnitProduct | SeedWeighedProduct;

export interface SeedCatalog {
  readonly products: readonly SeedProduct[];
}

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
  readonly stores: readonly ('demo' | 'kati')[];
  readonly probe: 'test-item' | 'everyday' | 'requires-check' | 'weighed';
}

export declare const SCALE_LABEL_GRAMS: readonly (500 | 1000)[];
export declare function scaleLineTotalCentavos(pricePerKgCentavos: number, grams: number): number;
export declare function buildTestCatalog(seed: SeedCatalog): TestCatalogProduct[];
export declare function catalogCodes(catalog: readonly TestCatalogProduct[]): string[];
export declare function renderTestCatalogBarcodesModule(catalog: readonly TestCatalogProduct[]): string;
