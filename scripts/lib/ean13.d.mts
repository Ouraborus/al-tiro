/** Types for ean13.mjs (used from TypeScript by the E2E suite). */
export declare function gs1CheckDigit(digits: string): number;
export declare function ean13Modules(code: string): { on: boolean; guard: boolean }[];
