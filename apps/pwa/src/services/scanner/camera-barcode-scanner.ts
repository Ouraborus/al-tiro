import { err, ok, type Result } from '@al-tiro/domain';
import type { BarcodeScanner, ScannerFailure, ScannerSession, TorchControl } from './barcode-scanner';
import { createDetector, type Detector } from './detector';

/**
 * Minimum time between two decodes. A phone camera presents 30–60 frames per second and decoding
 * every one of them buys nothing: the shopper has to move the barcode into the viewfinder and a
 * read only has to feel immediate. Eight reads a second is still instant to a human and keeps the
 * main thread free for the rest of the screen (#257).
 */
const READ_INTERVAL_MS = 120;

type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };
type TorchConstraint = MediaTrackConstraintSet & { torch?: boolean };
interface WakeLockSentinelLike {
  release(): Promise<void>;
}

/** The part of `HTMLVideoElement.requestVideoFrameCallback` this adapter needs. */
interface VideoFrameMetadataLike {
  readonly presentedFrames?: number;
}

/** The reading loop of a running camera: paced frames, and the controls the screen calls. */
interface FrameReading {
  pause(): void;
  resume(): void;
  stop(): void;
}

/**
 * Adapter: the rear camera through `getUserMedia`, read by a `Detector` (native or ZXing).
 * Frames are driven by `requestVideoFrameCallback` at a bounded cadence — never one decode per
 * presented frame — and decoding pauses while the page is hidden. While it runs it keeps the
 * screen awake (Screen Wake Lock, where available); everything is released by `stop()`.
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

    const reading = this.readFrames(video, detector, onFrame);

    let wakeLock: WakeLockSentinelLike | null = null;
    const nav = this.win.navigator as Navigator & {
      wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
    };
    nav.wakeLock
      ?.request('screen')
      .then((lock) => {
        if (!reading.stopped()) wakeLock = lock;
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
      pause: reading.pause,
      resume: reading.resume,
      stop() {
        reading.stop();
        stopTracks(stream);
        video.srcObject = null;
        void wakeLock?.release().catch(() => undefined);
        wakeLock = null;
      },
    });
  }

  /**
   * The decode loop. `requestVideoFrameCallback` tells us when the camera actually presents a
   * frame, so the cadence follows the camera instead of a timer racing it; the same frame is
   * never decoded twice. Without it, a timer keeps the same bounded cadence. The loop also parks
   * itself when the page is hidden and resumes on `visibilitychange`.
   */
  private readFrames(
    video: HTMLVideoElement,
    detector: Detector,
    onFrame: (code: string | null) => void,
  ): FrameReading & { stopped(): boolean } {
    const doc = this.win.document;
    const supportsFrames = typeof video.requestVideoFrameCallback === 'function';
    let running = true;
    let paused = false;
    let pageHidden = doc?.visibilityState === 'hidden';
    let reading = false;
    let lastReadAt = Number.NEGATIVE_INFINITY;
    let lastPresentedFrame = -1;
    let frameHandle = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function active(): boolean {
      return running && !paused && !pageHidden;
    }

    function cancelScheduled(): void {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (frameHandle !== 0) video.cancelVideoFrameCallback(frameHandle);
      frameHandle = 0;
    }

    async function read(): Promise<void> {
      let seen: string | null = null;
      if (video.readyState >= 2) {
        try {
          for (const { rawValue } of await detector.detect(video)) {
            if (!active()) return;
            if (rawValue) {
              seen = rawValue;
              break;
            }
          }
        } catch {
          // A frame that cannot be read is not an error; try the next one.
        }
      }
      if (!active()) return;
      // `null` is meaningful: it is how the screen knows the code left the camera.
      onFrame(seen);
    }

    function readThenSchedule(): void {
      reading = true;
      void read().finally(() => {
        reading = false;
        schedule();
      });
    }

    function schedule(): void {
      if (!active() || reading) return;
      if (supportsFrames) {
        if (frameHandle === 0) frameHandle = video.requestVideoFrameCallback(onVideoFrame);
      } else {
        timer = setTimeout(readThenSchedule, READ_INTERVAL_MS);
      }
    }

    function onVideoFrame(now: number, metadata: VideoFrameMetadataLike): void {
      frameHandle = 0;
      if (!active()) return;
      const presented = metadata.presentedFrames ?? -1;
      // A frame may be presented again before it changes, and the budget is what keeps the
      // decoder away from every camera frame.
      if (presented === lastPresentedFrame || now - lastReadAt < READ_INTERVAL_MS) {
        schedule();
        return;
      }
      lastPresentedFrame = presented;
      lastReadAt = now;
      readThenSchedule();
    }

    function onVisibilityChange(): void {
      const hidden = doc?.visibilityState === 'hidden';
      if (hidden === pageHidden) return;
      pageHidden = hidden;
      if (hidden) {
        cancelScheduled();
        return;
      }
      // Read the frame in front of the camera right away, not a stale one.
      lastReadAt = Number.NEGATIVE_INFINITY;
      lastPresentedFrame = -1;
      schedule();
    }

    doc?.addEventListener('visibilitychange', onVisibilityChange);
    if (supportsFrames) schedule();
    else readThenSchedule();

    return {
      stopped: () => !running,
      pause(): void {
        if (paused) return;
        paused = true;
        cancelScheduled();
      },
      resume(): void {
        if (!paused) return;
        paused = false;
        lastReadAt = Number.NEGATIVE_INFINITY;
        lastPresentedFrame = -1;
        schedule();
      },
      stop(): void {
        running = false;
        cancelScheduled();
        doc?.removeEventListener('visibilitychange', onVisibilityChange);
      },
    };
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
