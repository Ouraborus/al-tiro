import type { Result } from '@al-tiro/domain';
import type { ScannerFailure, ScannerSession } from './barcode-scanner';
import { CameraBarcodeScanner } from './camera-barcode-scanner';
import { createDetector } from './detector';
import { QR_FORMATS, type QrScanner } from './qr-scanner';

/**
 * Adapter: the rear camera reading QR codes. Reuses the shopper scanner (same permissions, wake
 * lock, torch and cleanup) with a QR-only detector, so a staff phone behaves like a shopper phone.
 */
export class CameraQrScanner implements QrScanner {
  private readonly reader: CameraBarcodeScanner;

  constructor(win: Window = window) {
    this.reader = new CameraBarcodeScanner(win, () => createDetector(win, QR_FORMATS));
  }

  start(
    video: HTMLVideoElement,
    onFrame: (text: string | null) => void,
  ): Promise<Result<ScannerSession, ScannerFailure>> {
    return this.reader.start(video, onFrame);
  }
}
