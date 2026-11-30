import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { ean13Modules } from '../../scripts/lib/ean13.mjs';

/** Barcode the fake camera shows: Leche deslactosada alpura 1 L ($28.50) in the demo catalog. */
export const CAMERA_BARCODE = '7501055901425';
export const FAKE_CAMERA_FILE = resolve(import.meta.dirname, '../.fixtures/barcode.y4m');

const WIDTH = 640;
const HEIGHT = 480;
const MODULE = 4; // px per bar module
const BAR_HEIGHT = 220;
const WHITE = 235; // video-range luma
const BLACK = 16;

/**
 * Writes a Y4M video (raw I420) of an EAN-13 barcode for Chromium's
 * `--use-file-for-fake-video-capture`, so the E2E suite drives the real camera pipeline:
 * getUserMedia → detector → API.
 */
export function writeFakeCameraVideo(code = CAMERA_BARCODE, file = FAKE_CAMERA_FILE): void {
  const modules = ean13Modules(code);
  const luma = new Uint8Array(WIDTH * HEIGHT).fill(WHITE);
  const left = Math.round((WIDTH - modules.length * MODULE) / 2);
  const top = Math.round((HEIGHT - BAR_HEIGHT) / 2);
  modules.forEach(({ on }, i) => {
    if (!on) return;
    for (let y = top; y < top + BAR_HEIGHT; y++) {
      luma.fill(BLACK, y * WIDTH + left + i * MODULE, y * WIDTH + left + (i + 1) * MODULE);
    }
  });
  const chroma = new Uint8Array((WIDTH / 2) * (HEIGHT / 2)).fill(128);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, chroma, chroma]);
  const header = Buffer.from(`YUV4MPEG2 W${WIDTH} H${HEIGHT} F10:1 Ip A1:1 C420jpeg\n`);

  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.concat([header, ...Array.from({ length: 10 }, () => frame)]));
}
