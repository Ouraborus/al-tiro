import { RETAIL_FORMATS } from './barcode-scanner';

/** The part of the Barcode Detection API we use. */
export interface Detector {
  detect(source: HTMLVideoElement): Promise<readonly { readonly rawValue: string }[]>;
}

interface DetectorConstructor {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}

/**
 * Strategy: the browser's own `BarcodeDetector` when it reads retail formats (Chrome on Android,
 * macOS), otherwise a WebAssembly build of ZXing (iPhone, Firefox). The fallback is only
 * downloaded on the phones that need it, and its WebAssembly file is served by us, never by a CDN.
 */
export async function createDetector(win: Window = window): Promise<Detector> {
  const native = (win as unknown as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
  if (native) {
    try {
      const supported = await native.getSupportedFormats();
      const formats = RETAIL_FORMATS.filter((format) => supported.includes(format));
      if (formats.includes('ean_13')) return new native({ formats });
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
  return new BarcodeDetector({ formats: [...RETAIL_FORMATS] });
}
