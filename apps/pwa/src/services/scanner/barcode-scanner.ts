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

/** A running camera. stop() as soon as the screen stops scanning (battery, privacy). */
export interface ScannerSession {
  readonly torch: TorchControl | null;
  /**
   * Stops reading frames without closing the camera. Use it while the screen cannot use a read:
   * the tab is hidden, another app or a sheet covers it, or the phone is turning. The stream
   * stays open so resuming does not renegotiate permission nor flash the viewfinder; `stop()` is
   * still the call that turns the camera off.
   */
  pause(): void;
  /** Resumes reading after `pause()`. The next presented frame is read at once, not a stale one. */
  resume(): void;
  stop(): void;
}

/**
 * Port: reads retail barcodes (EAN-13, EAN-8, UPC-A, UPC-E) from the rear camera.
 * `onFrame` runs after each decode the adapter performs, at a bounded rate and never for every
 * camera frame: the digits of the first barcode seen, or `null` when the frame has none. The
 * `null` is what tells callers that a code left the view.
 */
export interface BarcodeScanner {
  start(
    video: HTMLVideoElement,
    onFrame: (code: string | null) => void,
  ): Promise<Result<ScannerSession, ScannerFailure>>;
}

/** Barcode formats a supermarket uses on packaged goods and scale labels. */
export const RETAIL_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'] as const;
