import type { Result } from '@al-tiro/domain';

/**
 * Why the camera could not start.
 * - `denied`: the shopper (or a policy) refused the camera.
 * - `unsupported`: no camera, no camera API, or not a secure context.
 * - `unavailable`: the camera exists but could not start (in use by another app, hardware error).
 */
export type ScannerFailure = 'denied' | 'unsupported' | 'unavailable';

/** The phone's flashlight, when the camera exposes it. */
export interface TorchControl {
  /** Turns it on or off. Resolves to the new state actually applied. */
  set(on: boolean): Promise<boolean>;
}

/** A running camera. Stop it as soon as the screen stops scanning (battery, privacy). */
export interface ScannerSession {
  readonly torch: TorchControl | null;
  stop(): void;
}

/**
 * Port: reads retail barcodes (EAN-13, EAN-8, UPC-A, UPC-E) from the rear camera.
 * `onCode` receives the digits of every barcode seen; callers decide what to do with repeats.
 */
export interface BarcodeScanner {
  start(
    video: HTMLVideoElement,
    onCode: (code: string) => void,
  ): Promise<Result<ScannerSession, ScannerFailure>>;
}

/** Barcode formats a supermarket uses on packaged goods and scale labels. */
export const RETAIL_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'] as const;
