import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { defaultClientConditions, defineConfig, type Plugin, type ProxyOptions } from 'vite';

const SW_ENTRY = 'sw';
const SW_FILE = 'sw.js';
const PLACEHOLDER = /(["'`])__AT_PRECACHE_MANIFEST__\1/;
const SOURCE_MAP_COMMENT = /\/\*#\s*sourceMappingURL=[^*]*\*\/\s*/g;

/**
 * Inlines the entry stylesheet(s) directly into `index.html` and drops the emitted `.css`/`.map`
 * files before the service worker precache manifest is hashed. Eliminates one render-blocking
 * round trip on initial load (#263); lazy feature CSS chunks stay separate and load on demand.
 * Runs without a style nonce by design (ADR-0018): adding a nonce/hash to `style-src` would
 * disable `'unsafe-inline'` in CSP Level 3 and break Google Sign-In's fallback button on Safari.
 */
function inlineEntryCss(): Plugin {
  const decode = (source: string | Uint8Array): string =>
    typeof source === 'string' ? source : new TextDecoder().decode(source);

  return {
    name: 'al-tiro:inline-entry-css',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const htmlAsset = bundle['index.html'];
      if (htmlAsset?.type !== 'asset') throw new Error('index.html missing from the build');

      let inlinedCount = 0;
      const html = decode(htmlAsset.source).replace(/<link\b[^>]*>/g, (tag) => {
        if (!/\brel="stylesheet"/.test(tag)) return tag;
        const hrefMatch = /\bhref="\/(assets\/[^"]+\.css)"/.exec(tag);
        if (!hrefMatch) return tag;

        const file = hrefMatch[1];
        if (!file) throw new Error(`Empty stylesheet href in ${tag}`);
        const cssAsset = bundle[file];
        if (cssAsset?.type !== 'asset') {
          throw new Error(`Entry stylesheet ${file} missing from the build`);
        }
        const css = decode(cssAsset.source)
          .replace(SOURCE_MAP_COMMENT, '')
          .trim()
          .replace(/<\/style/gi, '\\3c /style');

        // It is inlined now: drop the emitted file and its map so they are neither written nor
        // precached. `Reflect.deleteProperty` keeps the dynamic key out of the `delete` lint rule.
        Reflect.deleteProperty(bundle, file);
        Reflect.deleteProperty(bundle, `${file}.map`);
        inlinedCount += 1;
        return `<style>${css}</style>`;
      });

      if (inlinedCount === 0) {
        throw new Error('No entry stylesheet <link> found in index.html');
      }
      htmlAsset.source = html;
    },
  };
}

/**
 * Video is never part of the offline shell: the landing loop (#362) streams on demand, so a
 * shopper installing the app on a weak connection does not download it. The printable barcode
 * sheet (#418) is the same: a 180 KB static page opened from the guide in another tab, not part of
 * the app shell, so it stays out of the install download.
 */
const NOT_PRECACHED = /\.(mp4|webm)$|^codigos-demo\.html$/i;

/** Files from `public/` that belong to the app shell (manifest, icons, favicon). */
function publicFiles(dir: string): string[] {
  const walk = (current: string): string[] =>
    readdirSync(current).flatMap((name) => {
      const path = join(current, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
  try {
    return walk(dir)
      .map((path) => relative(dir, path).split(sep).join('/'))
      .filter((file) => !NOT_PRECACHED.test(file));
  } catch {
    return [];
  }
}

/**
 * Writes the precache list and a content-derived version into `sw.js`, after every other file
 * of the build is known. A new deploy changes the version, so the service worker updates.
 */
function precacheServiceWorker(publicDir: string): Plugin {
  return {
    name: 'al-tiro:precache-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const worker = bundle[SW_FILE];
      if (worker?.type !== 'chunk') throw new Error(`${SW_FILE} missing from the build`);

      // Large, rarely needed files (the WebAssembly barcode reader for phones without a native
      // one) are cached by the worker on first use instead of downloaded by everyone.
      const built = Object.keys(bundle).filter(
        (file) => file !== SW_FILE && !file.endsWith('.map') && !file.endsWith('.wasm'),
      );
      const fromPublic = publicFiles(publicDir).filter((file) => file !== SW_FILE);
      const urls = [...new Set([...built, ...fromPublic])].map((file) => `/${file}`).sort();

      const hash = createHash('sha256');
      for (const url of urls) hash.update(url);
      for (const file of fromPublic) hash.update(readFileSync(join(publicDir, file)));
      for (const file of built) {
        const output = bundle[file];
        if (output?.type === 'asset') hash.update(output.source);
        else if (output?.type === 'chunk') hash.update(output.code);
      }
      const manifest = { version: hash.digest('hex').slice(0, 12), urls };

      if (!PLACEHOLDER.test(worker.code)) throw new Error('Precache placeholder not found in sw.js');
      worker.code = worker.code.replace(PLACEHOLDER, JSON.stringify(manifest));
    },
  };
}

// The API runs on :3000 in development and in the E2E suite; the PWA calls it same-origin.
const apiProxy: Record<string, ProxyOptions> = Object.fromEntries(
  ['/v1', '/health'].map((path) => [path, { target: process.env['API_ORIGIN'] ?? 'http://localhost:3000' }]),
);

export default defineConfig({
  resolve: {
    // Resolve workspace packages (@al-tiro/*) to their TypeScript sources during development.
    conditions: ['source', ...defaultClientConditions],
  },
  server: {
    host: true, // reachable from a phone on the same network
    port: 5173,
    proxy: apiProxy,
  },
  preview: {
    port: 4173,
    proxy: apiProxy,
  },
  plugins: [inlineEntryCss(), precacheServiceWorker(resolve(import.meta.dirname, 'public'))],
  build: {
    target: 'baseline-widely-available',
    sourcemap: true,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        [SW_ENTRY]: resolve(import.meta.dirname, 'src/app/sw/service-worker.ts'),
      },
      output: {
        // The service worker needs a stable address at the root to control the whole app.
        entryFileNames: (chunk) => (chunk.name === SW_ENTRY ? SW_FILE : 'assets/[name]-[hash].js'),
      },
    },
  },
});
