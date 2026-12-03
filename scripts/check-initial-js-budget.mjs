#!/usr/bin/env node
/**
 * Fails the build when the PWA's **initial JavaScript** exceeds the AGENTS.md §4.6 budget
 * (`< 100 KB gzip`, #190).
 *
 * "Initial JS" is what the browser must download before the first screen can run: the module
 * entry script in `apps/pwa/dist/index.html` plus the chunks Vite preloads for it
 * (`<link rel="modulepreload">`, i.e. its static imports). Lazily imported screens and the
 * scanner's WebAssembly decoder are not part of it; an eager dependency that joins the entry
 * graph does count, which is the regression this guards against.
 *
 * Run after `npm run build --workspace @al-tiro/pwa` (the root `npm run build` does both).
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** AGENTS.md §4.6: initial JS < 100 KB gzip. Bytes, because `du`-style KiB is not a spec. */
const BUDGET_BYTES = 100 * 1024;
const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/pwa/dist');
const indexFile = join(dist, 'index.html');

/** Local `.js` files the document needs before the app can start, in document order. */
function initialScripts(html) {
  const urls = new Set();
  for (const tag of html.matchAll(/<script\b[^>]*>/g)) {
    const src = /\bsrc="([^"]+)"/.exec(tag[0]);
    if (src) urls.add(src[1]);
  }
  for (const tag of html.matchAll(/<link\b[^>]*>/g)) {
    if (!/\brel="modulepreload"/.test(tag[0])) continue;
    const href = /\bhref="([^"]+)"/.exec(tag[0]);
    if (href) urls.add(href[1]);
  }
  return [...urls].filter((url) => url.startsWith('/') && url.split('?')[0].endsWith('.js'));
}

const kb = (bytes) => (bytes / 1024).toFixed(1);

let html;
try {
  html = readFileSync(indexFile, 'utf8');
} catch {
  console.error(`No built PWA at ${indexFile}; run \`npm run build\` first.`);
  process.exit(1);
}

const scripts = initialScripts(html);
if (scripts.length === 0) {
  console.error(`No initial scripts found in ${indexFile}; the build output is not a PWA shell.`);
  process.exit(1);
}

const files = scripts.map((url) => {
  const file = join(dist, url.split('?')[0].replace(/^\//, ''));
  const bytes = readFileSync(file);
  return { url, raw: bytes.length, gzip: gzipSync(bytes).length };
});
const totalGzip = files.reduce((sum, file) => sum + file.gzip, 0);

console.log('Initial JavaScript budget (AGENTS.md §4.6: < 100 KB gzip)');
for (const file of files) {
  console.log(`  ${file.url}  ${kb(file.raw)} KB raw / ${kb(file.gzip)} KB gzip`);
}
console.log(`  total: ${kb(totalGzip)} KB gzip / ${kb(BUDGET_BYTES)} KB budget`);

if (totalGzip > BUDGET_BYTES) {
  console.error(
    `::error::Initial JavaScript is ${kb(totalGzip)} KB gzip, over the ${kb(BUDGET_BYTES)} KB budget. ` +
      'Move the dependency behind a dynamic import or remove it.',
  );
  process.exit(1);
}
console.log(`OK: ${kb(totalGzip)} KB gzip, ${kb(BUDGET_BYTES - totalGzip)} KB under budget.`);
