// Inline EAN-13 SVG for the landing test guide (#418), drawn from the same encoder as the
// printable sheet (scripts/lib/ean13.mjs).
//
// Same geometry as the sheet: 2 px per module, 11 modules of quiet zone on the left and 7 on the
// right (a phone must be able to scan it from a laptop screen), guard bars 8 px longer. The bars
// are a single path and the 13 digits one <text> with per-glyph x positions, so each barcode costs
// about a kilobyte of generated data and nothing is encoded at runtime.
import { ean13Modules } from './ean13.mjs';

const MODULE = 2;
const QUIET_LEFT = 11;
const QUIET_RIGHT = 7;
const WIDTH = (95 + QUIET_LEFT + QUIET_RIGHT) * MODULE;
const HEIGHT = 90;
const BAR_TOP = 4;
const BAR_HEIGHT = 62;
const GUARD_EXTRA = 8;
const DIGIT_Y = 84;
const DIGIT_SIZE = 14;

/** X centre of each of the 13 digits, matching the printable sheet's layout. */
const DIGIT_X = [
  4 * MODULE,
  ...Array.from({ length: 6 }, (_, i) => (QUIET_LEFT + 3 + i * 7 + 3.5) * MODULE),
  ...Array.from({ length: 6 }, (_, i) => (QUIET_LEFT + 50 + i * 7 + 3.5) * MODULE),
].join(' ');

export const EAN13_SVG_WIDTH = WIDTH;
export const EAN13_SVG_HEIGHT = HEIGHT;

/** One `d` for every bar run; guard and data bars are separated by at least one off module. */
function barPath(code) {
  const modules = ean13Modules(code);
  let d = '';
  let start = -1;
  let guard = false;

  const flush = (end) => {
    if (start < 0) return;
    const x = (QUIET_LEFT + start) * MODULE;
    const width = (end - start) * MODULE;
    const height = BAR_HEIGHT + (guard ? GUARD_EXTRA : 0);
    d += `M${x} ${BAR_TOP}h${width}v${height}h-${width}z`;
    start = -1;
  };

  modules.forEach((mod, i) => {
    if (mod.on && start >= 0 && mod.guard === guard) return;
    if (start >= 0) flush(i);
    if (mod.on) {
      start = i;
      guard = mod.guard;
    }
  });
  flush(modules.length);
  return d;
}

/**
 * A complete, decorative inline SVG for `code`: class and data-code set for the view, white quiet
 * zone, black bars and readable digits. `aria-hidden` because the guide shows the same code as
 * copyable text right next to it.
 */
export function ean13InlineSvg(code) {
  const path = barPath(code);
  return (
    `<svg class="landing__guide-barcode" data-code="${code}" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" aria-hidden="true" focusable="false" shape-rendering="crispEdges">` +
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="#ffffff"/>` +
    `<path d="${path}" fill="#000000"/>` +
    `<text x="${DIGIT_X}" y="${DIGIT_Y}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="${DIGIT_SIZE}" fill="#000000">${code}</text>` +
    `</svg>`
  );
}
