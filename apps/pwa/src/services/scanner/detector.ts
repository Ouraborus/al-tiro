import { RETAIL_FORMATS } from './barcode-scanner';

/** Barcode formats the app decodes: retail labels for shoppers, QR for staff receipts. */
export type SupportedFormat = 'ean_13' | 'ean_8' | 'upc_a' | 'upc_e' | 'qr_code';

/** The part of the Barcode Detection API we use. */
export interface Detector {
  detect(source: HTMLVideoElement): Promise<readonly { readonly rawValue: string }[]>;
}

interface DetectorConstructor {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}

/**
 * Strategy: the browser's own `BarcodeDetector` when it reads the requested formats (Chrome on
 * Android, macOS), otherwise a WebAssembly build of ZXing (iPhone, Firefox). The fallback is only
 * downloaded on the phones that need it, and its WebAssembly file is served by us, never by a CDN.
 */
export async function createDetector(
  win: Window = window,
  formats: readonly SupportedFormat[] = RETAIL_FORMATS,
): Promise<Detector> {
  const wanted: SupportedFormat[] = [...formats];
  const native = (win as unknown as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
  if (native) {
    try {
      const supported = await native.getSupportedFormats();
      const usable = wanted.filter((format) => supported.includes(format));
      // The first format is the one the screen cannot work without (EAN-13 for goods, QR for passes).
      if (usable[0] === wanted[0]) return new native({ formats: usable });
    } catch {
      // Fall through to the WebAssembly reader.
    }
  }
  const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ]);
  prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
    },
  });
  return new BarcodeDetector({ formats: wanted });
}
