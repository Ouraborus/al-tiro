// Generates the PWA icons in apps/pwa/public/icons/ from the Al Tiro logo.
//
//   node scripts/generate-app-icons.mjs
//
// Source: docs/brand/al-tiro-logo.png (the sticker logo: scanner frame, cart and receipt, on a
// transparent background, trimmed to the frame). Its dark outlines need a light ground, so every
// icon puts it on papel (#FCFDFB): a rounded square for the "any" icons and the favicon, full
// bleed where the platform applies its own mask (Android maskable, iOS).
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'apps/pwa/public/icons');
const logo = readFileSync(resolve(root, 'docs/brand/al-tiro-logo.png')).toString('base64');

const PAPER = '#FCFDFB';
const BOX = 512;

/**
 * The logo on papel. `scale` is the logo's share of the side; `radius` rounds the corners
 * (0 for full bleed). Maskable icons keep the logo inside the safe zone: a circle of 80% of the
 * size, so a square logo can take at most 0.8 / √2 ≈ 0.56 of the side.
 */
const icon = (scale, radius) => {
  const size = BOX * scale;
  const at = (BOX - size) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BOX} ${BOX}">
<rect width="${BOX}" height="${BOX}" rx="${radius}" fill="${PAPER}"/>
<image href="data:image/png;base64,${logo}" x="${at}" y="${at}" width="${size}" height="${size}"/>
</svg>`;
};

const png = (markup, size) => new Resvg(markup, { fitTo: { mode: 'width', value: size } }).render().asPng();

const rounded = icon(0.86, BOX * 0.28);

/** SVG favicon that carries a 96 px raster: the logo has too much detail to redraw as paths. */
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><image href="data:image/png;base64,${png(
  rounded,
  96,
).toString('base64')}" width="32" height="32"/></svg>`;

mkdirSync(out, { recursive: true });
const files = {
  'favicon.svg': favicon,
  'icon-192.png': png(rounded, 192),
  'icon-512.png': png(rounded, 512),
  'maskable-192.png': png(icon(0.56, 0), 192),
  'maskable-512.png': png(icon(0.56, 0), 512),
  'apple-touch-icon.png': png(icon(0.8, 0), 180),
};
for (const [name, content] of Object.entries(files)) writeFileSync(resolve(out, name), content);
console.log(`Wrote ${Object.keys(files).length} icons to apps/pwa/public/icons/`);
