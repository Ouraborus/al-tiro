import type { Result } from '@al-tiro/domain';
import type { ScannerFailure, ScannerSession } from './barcode-scanner';

/** QR codes the staff camera reads (the digital receipt, the store's entry code later). */
export const QR_FORMATS = ['qr_code'] as const;

/**
 * Port: reads QR codes from the rear camera. Same shape as `BarcodeScanner` on purpose — same
 * camera, same permissions, same failure modes — but a separate port so the shopper flow and the
 * staff flow never share a decoder configuration by accident.
 */
export interface QrScanner {
  /**
   * `onFrame` runs after each decode the adapter performs, at a bounded rate and never for every
   * camera frame, with the text of the first QR in view, or `null` when there is none. The `null`
   * is what tells callers that a code left the view.
   */
  start(
    video: HTMLVideoElement,
    onFrame: (text: string | null) => void,
  ): Promise<Result<ScannerSession, ScannerFailure>>;
}
