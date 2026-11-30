// Generates the PWA icons in apps/pwa/public/icons/ from the Al Tiro mark.
//
//   node scripts/generate-app-icons.mjs
//
// The mark's paths are read from apps/pwa/src/ui/brand/logo-mark.ts, so the icons never drift
// from the logo used in the UI. Colours: verde Al Tiro (#12784A) and papel (#FCFDFB).
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'apps/pwa/public/icons');
const source = readFileSync(resolve(root, 'apps/pwa/src/ui/brand/logo-mark.ts'), 'utf8');

const BRAND = '#12784A';
const PAPER = '#FCFDFB';

const paths = [...source.matchAll(/<path d="([^"]+)"(?: stroke-width="([\d.]+)")?/g)].map(([, d, width]) => ({
  d,
  width: Number(width ?? 2.4),
}));
if (paths.length !== 2)
  throw new Error(`Expected the viewfinder and the check in logo-mark.ts, found ${paths.length}`);

/** The mark's strokes, scaled by `scale` around the centre of the 32×32 box. */
const strokes = (scale) => {
  const offset = 16 * (1 - scale);
  return `<g transform="translate(${offset} ${offset}) scale(${scale})" fill="none" stroke="${PAPER}" stroke-linecap="round" stroke-linejoin="round">${paths
    .map(({ d, width }) => `<path d="${d}" stroke-width="${width}"/>`)
    .join('')}</g>`;
};

const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${body}</svg>`;

/** Rounded square, as in the UI: for "any" icons and the favicon. */
const rounded = svg(`<rect width="32" height="32" rx="9" fill="${BRAND}"/>${strokes(1)}`);
/** Full bleed: the platform applies its own mask (Android adaptive icons, iOS). The strokes
 * sit inside the maskable safe zone (a circle of 80% of the size). */
const fullBleed = (scale) => svg(`<rect width="32" height="32" fill="${BRAND}"/>${strokes(scale)}`);

const png = (markup, size) => new Resvg(markup, { fitTo: { mode: 'width', value: size } }).render().asPng();

mkdirSync(out, { recursive: true });
const files = {
  'favicon.svg': rounded,
  'icon-192.png': png(rounded, 192),
  'icon-512.png': png(rounded, 512),
  'maskable-192.png': png(fullBleed(0.72), 192),
  'maskable-512.png': png(fullBleed(0.72), 512),
  'apple-touch-icon.png': png(fullBleed(0.82), 180),
};
for (const [name, content] of Object.entries(files)) writeFileSync(resolve(out, name), content);
console.log(`Wrote ${Object.keys(files).length} icons to apps/pwa/public/icons/`);
