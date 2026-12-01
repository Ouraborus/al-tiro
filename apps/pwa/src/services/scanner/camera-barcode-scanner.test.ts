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

describe('FakeBarcodeScanner', () => {
  it('only reads while running and can fail on purpose', async () => {
    const fake = new FakeBarcodeScanner();
    const codes: (string | null)[] = [];
    const session = await fake.start(document.createElement('video'), (code) => codes.push(code));
    fake.read('1');
    fake.clear();
    if (session.ok) {
      expect(await session.value.torch?.set(true)).toBe(true);
      session.value.stop();
    }
    fake.read('2');
    expect(codes).toEqual(['1', null]);
    expect(fake.torchOn).toBe(false);
    expect(
      await new FakeBarcodeScanner('denied').start(document.createElement('video'), () => undefined),
    ).toEqual({
      ok: false,
      error: 'denied',
    });
  });
});
