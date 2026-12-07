import { err, ok, type Result } from '@al-tiro/domain';
import type { ScannerFailure, ScannerSession } from './barcode-scanner';
import type { QrScanner } from './qr-scanner';

/** Adapter: a scripted QR camera. `read(text)` simulates a code in front of it. */
export class FakeQrScanner implements QrScanner {
  starts = 0;
  running = false;
  paused = false;
  private listener: ((text: string | null) => void) | null = null;

  constructor(private readonly failure: ScannerFailure | null = null) {}

  async start(
    _video: HTMLVideoElement,
    onFrame: (text: string | null) => void,
  ): Promise<Result<ScannerSession, ScannerFailure>> {
    this.starts += 1;
    if (this.failure) return err(this.failure);
    this.running = true;
    this.paused = false;
    this.listener = onFrame;
    return ok({
      torch: null,
      pause: () => {
        this.paused = true;
      },
      resume: () => {
        this.paused = false;
      },
      stop: () => {
        this.running = false;
        this.paused = false;
        this.listener = null;
      },
    });
  }

  /** Simulates the camera reading a QR. Ignored while stopped or paused, like a real camera. */
  read(text: string): void {
    if (this.running && !this.paused) this.listener?.(text);
  }

  /** Simulates a frame with no QR. */
  clear(): void {
    if (this.running && !this.paused) this.listener?.(null);
  }
}
