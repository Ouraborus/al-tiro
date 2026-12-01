import { err, ok, type Result } from '@al-tiro/domain';
import type { BarcodeScanner, ScannerFailure, ScannerSession, TorchControl } from './barcode-scanner';
import { createDetector, type Detector } from './detector';

/** Time between two reads. Enough to feel instant; light on the CPU of a mid-range phone. */
const READ_INTERVAL_MS = 120;

type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };
type TorchConstraint = MediaTrackConstraintSet & { torch?: boolean };
interface WakeLockSentinelLike {
  release(): Promise<void>;
}

/**
 * Adapter: the rear camera through `getUserMedia`, read by a `Detector` (native or ZXing).
 * While it runs it keeps the screen awake (Screen Wake Lock, where available) so the phone does
 * not lock mid-aisle; everything is released by `stop()`.
 */
export class CameraBarcodeScanner implements BarcodeScanner {
  constructor(
    private readonly win: Window = window,
    private readonly detectorFactory: () => Promise<Detector> = () => createDetector(win),
  ) {}

  async start(
    video: HTMLVideoElement,
    onFrame: (code: string | null) => void,
  ): Promise<Result<ScannerSession, ScannerFailure>> {
    const media = this.win.navigator.mediaDevices;
    if (typeof media?.getUserMedia !== 'function') return err('unsupported');

    let stream: MediaStream;
    try {
      stream = await media.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
    } catch (error) {
      return err(failureFor(error));
    }

    let detector: Detector;
    try {
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      await video.play();
      detector = await this.detectorFactory();
    } catch {
      stopTracks(stream);
      return err('unavailable');
    }

    let running = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (!running) return;
      let seen: string | null = null;
      if (video.readyState >= 2) {
        try {
          for (const { rawValue } of await detector.detect(video)) {
            if (!running) return;
            if (rawValue) {
              seen = rawValue;
              break;
            }
          }
        } catch {
          // A frame that cannot be read is not an error; try the next one.
        }
      }
      if (!running) return;
      // `null` is meaningful: it is how the screen knows the code left the camera.
      onFrame(seen);
      timer = setTimeout(() => void read(), READ_INTERVAL_MS);
    };
    void read();

    let wakeLock: WakeLockSentinelLike | null = null;
    const nav = this.win.navigator as Navigator & {
      wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
    };
    nav.wakeLock
      ?.request('screen')
      .then((lock) => {
        if (running) wakeLock = lock;
        else void lock.release();
      })
      .catch(() => undefined);

    const [track] = stream.getVideoTracks();
    const capabilities = (track?.getCapabilities?.() ?? {}) as TorchCapabilities;
    const torch: TorchControl | null =
      track && capabilities.torch
        ? {
            async set(on) {
              try {
                await track.applyConstraints({ advanced: [{ torch: on } as TorchConstraint] });
                return on;
              } catch {
                return !on;
              }
            },
          }
        : null;

    return ok({
      torch,
      stop() {
        running = false;
        clearTimeout(timer);
        stopTracks(stream);
        video.srcObject = null;
        void wakeLock?.release().catch(() => undefined);
        wakeLock = null;
      },
    });
  }
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

function failureFor(error: unknown): ScannerFailure {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'TypeError')
    return 'unsupported';
  return 'unavailable';
}
