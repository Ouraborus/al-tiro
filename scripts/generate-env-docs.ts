// Generates/checks the environment documentation from apps/api/src/main/config.ts (#193).
// Write: npm run env:docs     Check (CI): npm run env:docs:check
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  renderEnvExample,
  renderOperationsTable,
  replaceEnvDocsBlock,
} from '../apps/api/src/main/env-docs.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = resolve(root, '.env.example');
const operationsPath = resolve(root, 'docs/OPERATIONS.md');
const check = process.argv.includes('--check');

const expectEnv = renderEnvExample();
const operations = readFileSync(operationsPath, 'utf8');
const expectedOperations = replaceEnvDocsBlock(operations, renderOperationsTable());
if (expectedOperations === null) {
  console.error(
    `docs/OPERATIONS.md is missing ${'<!-- env-docs:start -->'}/${'<!-- env-docs:end -->'} markers`,
  );
  process.exit(1);
}

if (check) {
  const drift: string[] = [];
  if (readFileSync(envPath, 'utf8') !== expectEnv) drift.push('.env.example');
  if (operations !== expectedOperations) drift.push('docs/OPERATIONS.md');
  if (drift.length > 0) {
    console.error(`Environment docs are out of date (${drift.join(', ')}). Run: npm run env:docs`);
    process.exit(1);
  }
  console.log('Environment docs are in sync with the config schema.');
} else {
  writeFileSync(envPath, expectEnv);
  writeFileSync(operationsPath, expectedOperations);
  console.log('Wrote .env.example and docs/OPERATIONS.md from the config schema.');
}
