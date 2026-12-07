import { err, ok, type Result } from '@al-tiro/domain';
import type { BarcodeScanner, ScannerFailure, ScannerSession } from './barcode-scanner';

/** Adapter: a scripted camera. `read(code)` simulates a barcode in front of it. */
export class FakeBarcodeScanner implements BarcodeScanner {
  starts = 0;
  running = false;
  paused = false;
  torchOn = false;
  private listener: ((code: string | null) => void) | null = null;

  constructor(
    private readonly failure: ScannerFailure | null = null,
    private readonly hasTorch = true,
  ) {}

  async start(
    _video: HTMLVideoElement,
    onFrame: (code: string | null) => void,
  ): Promise<Result<ScannerSession, ScannerFailure>> {
    this.starts += 1;
    if (this.failure) return err(this.failure);
    this.running = true;
    this.paused = false;
    this.listener = onFrame;
    return ok({
      torch: this.hasTorch
        ? {
            set: async (on: boolean) => {
              this.torchOn = on;
              return on;
            },
          }
        : null,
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
        this.torchOn = false;
      },
    });
  }

  /** Simulates the camera reading `code`. Ignored while stopped or paused, like a real camera. */
  read(code: string): void {
    if (this.running && !this.paused) this.listener?.(code);
  }

  /** Simulates a frame with no barcode: the code left the camera. */
  clear(): void {
    if (this.running && !this.paused) this.listener?.(null);
  }
}
