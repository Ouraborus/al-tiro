// Regenerates docs/api/openapi.json from packages/contracts. Run: npm run openapi
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApiDocument } from '@al-tiro/contracts';

const target = resolve(dirname(fileURLToPath(import.meta.url)), '../docs/api/openapi.json');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`);
console.log(`Wrote ${target}`);
