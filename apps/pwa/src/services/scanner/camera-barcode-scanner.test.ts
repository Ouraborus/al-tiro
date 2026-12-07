import { describe, expect, it, vi } from 'vitest';
import { CameraBarcodeScanner } from './camera-barcode-scanner';
import { createDetector, type Detector } from './detector';
import { FakeBarcodeScanner } from './fake-barcode-scanner';

const fakeTrack = (torch = true) => ({
  stop: vi.fn(),
  getCapabilities: () => ({ torch }),
  applyConstraints: vi.fn(() => Promise.resolve()),
});

const setup = (
  options: { getUserMedia?: () => Promise<unknown>; reads?: string[][]; torch?: boolean } = {},
) => {
  const track = fakeTrack(options.torch ?? true);
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const release = vi.fn(() => Promise.resolve());
  const win = {
    navigator: {
      mediaDevices: { getUserMedia: options.getUserMedia ?? (() => Promise.resolve(stream)) },
      wakeLock: { request: vi.fn(() => Promise.resolve({ release })) },
    },
  } as unknown as Window;
  const reads = [...(options.reads ?? [])];
  const detector: Detector = {
    detect: vi.fn(async () => (reads.shift() ?? []).map((rawValue) => ({ rawValue }))),
  };
  // A stand-in for <video>: happy-dom has no media pipeline.
  const video = {
    play: vi.fn(() => Promise.resolve()),
    srcObject: null as unknown,
    muted: false,
    playsInline: false,
    readyState: 4,
  };
  return { scanner: new CameraBarcodeScanner(win, async () => detector), video, track, release, win };
};

describe('CameraBarcodeScanner', () => {
  it('reads codes from the camera until stopped, then releases camera and wake lock', async () => {
    const { scanner, video, track, release } = setup({ reads: [['7501055901425'], [], ['96385074']] });
    const frames: (string | null)[] = [];
    const result = await scanner.start(video as unknown as HTMLVideoElement, (frame) => frames.push(frame));
    if (!result.ok) throw new Error(result.error);
    await vi.waitFor(() =>
      expect(frames.filter((frame) => frame !== null)).toEqual(['7501055901425', '96385074']),
    );
    // The empty frame is reported too: that is how the screen knows the code left the view.
    expect(frames).toContain(null);

    result.value.stop();
    expect(track.stop).toHaveBeenCalled();
    expect(video.srcObject).toBeNull();
    await vi.waitFor(() => expect(release).toHaveBeenCalled());
  });

  it('controls the torch when the camera has one', async () => {
    const { scanner, video, track } = setup();
    const result = await scanner.start(video as unknown as HTMLVideoElement, () => undefined);
    if (!result.ok) throw new Error(result.error);
    expect(await result.value.torch?.set(true)).toBe(true);
    expect(track.applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
    track.applyConstraints.mockRejectedValueOnce(new Error('busy'));
    expect(await result.value.torch?.set(false)).toBe(true); // unchanged
    result.value.stop();

    const noTorch = setup({ torch: false });
    const plain = await noTorch.scanner.start(noTorch.video as unknown as HTMLVideoElement, () => undefined);
    expect(plain.ok && plain.value.torch).toBeNull();
    if (plain.ok) plain.value.stop();
  });

  it('maps camera failures', async () => {
    const failing = (name: string) =>
      setup({ getUserMedia: () => Promise.reject(new DOMException('x', name)) }).scanner.start(
        document.createElement('video'),
        () => undefined,
      );
    expect(await failing('NotAllowedError')).toEqual({ ok: false, error: 'denied' });
    expect(await failing('NotFoundError')).toEqual({ ok: false, error: 'unsupported' });
    expect(await failing('NotReadableError')).toEqual({ ok: false, error: 'unavailable' });

    const noApi = new CameraBarcodeScanner({ navigator: {} } as unknown as Window);
    expect(await noApi.start(document.createElement('video'), () => undefined)).toEqual({
      ok: false,
      error: 'unsupported',
    });

    const { scanner, video, track } = setup();
    video.play.mockRejectedValueOnce(new Error('autoplay'));
    expect(await scanner.start(video as unknown as HTMLVideoElement, () => undefined)).toEqual({
      ok: false,
      error: 'unavailable',
    });
    expect(track.stop).toHaveBeenCalled();
  });
});

describe('createDetector', () => {
  it("uses the browser's BarcodeDetector when it reads retail formats", async () => {
    const created: unknown[] = [];
    class NativeDetector {
      constructor(options: unknown) {
        created.push(options);
      }
      static getSupportedFormats = async () => ['qr_code', 'ean_13', 'ean_8', 'upc_a'];
      detect = async () => [];
    }
    await createDetector({ BarcodeDetector: NativeDetector } as unknown as Window);
    expect(created).toEqual([{ formats: ['ean_13', 'ean_8', 'upc_a'] }]);
  });
});

interface FrameCallbackMetadataLike {
  readonly presentedFrames: number;
}
type FrameCallback = (now: number, metadata: FrameCallbackMetadataLike) => void;

/**
 * A `<video>` that presents frames, like a browser with `requestVideoFrameCallback`, plus a fake
 * document whose visibility the test can flip.
 */
const framesSetup = (options: { hidden?: boolean } = {}) => {
  const track = fakeTrack(false);
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: options.hidden ? 'hidden' : 'visible',
    listeners,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  const win = {
    navigator: {
      mediaDevices: { getUserMedia: () => Promise.resolve(stream) },
      wakeLock: { request: () => Promise.resolve({ release: () => Promise.resolve() }) },
    },
    document: doc,
  } as unknown as Window;
  const pending = new Map<number, FrameCallback>();
  const cancelled: number[] = [];
  let nextHandle = 1;
  const video = {
    play: vi.fn(() => Promise.resolve()),
    srcObject: null as unknown,
    muted: false,
    playsInline: false,
    readyState: 4,
    requestVideoFrameCallback: vi.fn((callback: FrameCallback) => {
      const handle = nextHandle;
      nextHandle += 1;
      pending.set(handle, callback);
      return handle;
    }),
    cancelVideoFrameCallback: vi.fn((handle: number) => {
      cancelled.push(handle);
      pending.delete(handle);
    }),
  };
  const detector: Detector = {
    detect: vi.fn(async () => [{ rawValue: '7501055901425' }]),
  };
  const scanner = new CameraBarcodeScanner(win, async () => detector);
  const frames: (string | null)[] = [];
  const present = (now: number, presentedFrames: number) => {
    const callbacks = [...pending.values()];
    pending.clear();
    for (const callback of callbacks) callback(now, { presentedFrames });
  };
  const flipVisibility = (state: 'visible' | 'hidden') => {
    doc.visibilityState = state;
    for (const listener of [...listeners]) listener();
  };
  return {
    scanner,
    video,
    detector,
    frames,
    doc,
    present,
    flipVisibility,
    pending: () => pending.size,
    cancelled,
  };
};

describe('CameraBarcodeScanner frame pacing', () => {
  it('decodes from presented frames at a bounded rate, not once per frame', async () => {
    const setup = framesSetup();
    const result = await setup.scanner.start(setup.video as unknown as HTMLVideoElement, (frame) =>
      setup.frames.push(frame),
    );
    if (!result.ok) throw new Error(result.error);
    expect(setup.pending()).toBe(1); // waiting for the next presented frame

    setup.present(1_000, 10);
    await vi.waitFor(() => expect(setup.detector.detect).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(setup.pending()).toBe(1));

    // 30 fps camera: the next two frames arrive inside the 120 ms budget and are skipped.
    setup.present(1_030, 11);
    setup.present(1_060, 12);
    await vi.waitFor(() => expect(setup.pending()).toBe(1));
    expect(setup.detector.detect).toHaveBeenCalledTimes(1);

    // Past the budget with a new frame: one decode, one report.
    setup.present(1_130, 13);
    await vi.waitFor(() => expect(setup.detector.detect).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(setup.frames).toEqual(['7501055901425', '7501055901425']));

    // A frame presented again (same presentedFrames) is never decoded twice, however late.
    setup.present(1_140, 13);
    setup.present(1_200, 13);
    setup.present(1_260, 13);
    await vi.waitFor(() => expect(setup.pending()).toBe(1));
    expect(setup.detector.detect).toHaveBeenCalledTimes(2);

    result.value.stop();
    expect(setup.pending()).toBe(0);
    expect(setup.cancelled.length).toBeGreaterThan(0);
  });

  it('pauses and resumes reading when the screen says so, keeping the camera open', async () => {
    const setup = framesSetup();
    const result = await setup.scanner.start(setup.video as unknown as HTMLVideoElement, (frame) =>
      setup.frames.push(frame),
    );
    if (!result.ok) throw new Error(result.error);
    setup.present(1_000, 1);
    await vi.waitFor(() => expect(setup.detector.detect).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(setup.pending()).toBe(1));

    result.value.pause();
    expect(setup.pending()).toBe(0);
    expect(setup.cancelled.length).toBeGreaterThan(0);

    result.value.resume();
    // A resumed camera reads the frame in front of it at once.
    await vi.waitFor(() => expect(setup.pending()).toBe(1));
    setup.present(1_200, 2);
    await vi.waitFor(() => expect(setup.detector.detect).toHaveBeenCalledTimes(2));
    expect(setup.frames).toHaveLength(2);

    result.value.stop();
    expect(setup.pending()).toBe(0);
  });

  it('stops reading while the page is hidden and picks it up when it is back', async () => {
    const setup = framesSetup({ hidden: true });
    const result = await setup.scanner.start(setup.video as unknown as HTMLVideoElement, (frame) =>
      setup.frames.push(frame),
    );
    if (!result.ok) throw new Error(result.error);
    // Hidden at start: no frame request is armed, so no decode can run.
    expect(setup.pending()).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(setup.detector.detect).not.toHaveBeenCalled();

    setup.flipVisibility('visible');
    await vi.waitFor(() => expect(setup.pending()).toBe(1));
    setup.present(2_000, 1);
    await vi.waitFor(() => expect(setup.detector.detect).toHaveBeenCalledTimes(1));

    setup.flipVisibility('hidden');
    expect(setup.pending()).toBe(0);
    result.value.stop();
    expect(setup.doc.listeners.size).toBe(0); // the listener is removed with the session
  });
});

describe('FakeBarcodeScanner', () => {
  it('only reads while running and can fail on purpose', async () => {
    const fake = new FakeBarcodeScanner();
    const codes: (string | null)[] = [];
    const session = await fake.start(document.createElement('video'), (code) => codes.push(code));
    fake.read('1');
    fake.clear();
    if (session.ok) {
      expect(await session.value.torch?.set(true)).toBe(true);
      // Same pause/resume contract as the real adapter: no frames while paused.
      session.value.pause();
      fake.read('2');
      fake.clear();
      session.value.resume();
      fake.read('3');
    }
    fake.read('4');
    expect(codes).toEqual(['1', null, '3', '4']);
    if (session.ok) session.value.stop();
    fake.read('5');
    expect(codes).toEqual(['1', null, '3', '4']);
    expect(fake.torchOn).toBe(false);
    expect(
      await new FakeBarcodeScanner('denied').start(document.createElement('video'), () => undefined),
    ).toEqual({
      ok: false,
      error: 'denied',
    });
  });
});
