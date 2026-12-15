// Inline EAN-13 SVGs for the landing "Guía de pruebas" catalog (#418), generated from the demo
// seed so no encoder logic ships in the PWA bundle.
//
//   node scripts/generate-test-catalog-svgs.mjs          # write the generated module
//   node scripts/generate-test-catalog-svgs.mjs --check  # exit non-zero when the module is stale
//
// Reads apps/api/src/main/seed/demo-catalog.json and writes
// apps/pwa/src/features/landing/test-catalog-barcodes.generated.ts. The output is deterministic:
// the same seed and selection always produce the same bytes.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTestCatalog, catalogCodes, renderTestCatalogBarcodesModule } from './lib/test-catalog.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const seed = JSON.parse(readFileSync(resolve(root, 'apps/api/src/main/seed/demo-catalog.json'), 'utf8'));
const catalog = buildTestCatalog(seed);
const codes = catalogCodes(catalog);
const OUTPUT = resolve(root, 'apps/pwa/src/features/landing/test-catalog-barcodes.generated.ts');
const relativeOutput = relative(root, OUTPUT);
const expected = renderTestCatalogBarcodesModule(catalog);
const check = process.argv.slice(2).includes('--check');

if (check) {
  let current = null;
  try {
    current = readFileSync(OUTPUT, 'utf8');
  } catch {
    // Missing output counts as stale, same as a different one.
  }
  if (current !== expected) {
    console.error(`Stale generated barcodes: ${relativeOutput}`);
    console.error('Run `node scripts/generate-test-catalog-svgs.mjs` to regenerate it.');
    process.exit(1);
  }
  console.log(`Generated barcodes are in sync (${codes.length} codes): ${relativeOutput}`);
} else {
  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, expected);
  console.log(`Wrote ${codes.length} inline barcodes to ${relativeOutput}`);
}
