/** Types for ean13.mjs (used from TypeScript by the E2E suite and the PWA tests). */
export declare function gs1CheckDigit(digits: string): number;
export declare function scaleBarcode(itemCode: string, grams: number): string;
export declare function ean13Modules(code: string): { on: boolean; guard: boolean }[];
