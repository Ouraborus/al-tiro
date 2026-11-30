import { describe, expect, it, vi } from 'vitest';
import { BrowserCameraPermission, FakeCameraPermission } from './camera-permission';

const navigatorWith = (media: Partial<MediaDevices> | undefined, query?: () => Promise<{ state: string }>) =>
  ({
    mediaDevices: media,
    permissions: { query: query ?? (() => Promise.reject(new TypeError('camera not queryable'))) },
  }) as unknown as Navigator;

describe('BrowserCameraPermission', () => {
  it('reports unsupported without getUserMedia (no camera API or not a secure context)', async () => {
    const camera = new BrowserCameraPermission(navigatorWith(undefined));
    expect(await camera.status()).toBe('unsupported');
    expect(await camera.request()).toBe('unsupported');
  });

  it('reads the permission state, or assumes a prompt when it cannot be queried', async () => {
    const media = { getUserMedia: vi.fn() };
    expect(
      await new BrowserCameraPermission(navigatorWith(media, async () => ({ state: 'granted' }))).status(),
    ).toBe('granted');
    expect(await new BrowserCameraPermission(navigatorWith(media)).status()).toBe('prompt');
  });

  it('releases the camera right after the prompt and maps refusals', async () => {
    const stop = vi.fn();
    const granted = { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop }] })) };
    expect(await new BrowserCameraPermission(navigatorWith(granted as never)).request()).toBe('granted');
    expect(stop).toHaveBeenCalled();

    const failing = (name: string) =>
      new BrowserCameraPermission(
        navigatorWith({ getUserMedia: () => Promise.reject(new DOMException('x', name)) } as never),
      ).request();
    expect(await failing('NotAllowedError')).toBe('denied');
    expect(await failing('NotFoundError')).toBe('unsupported');
  });
});

describe('FakeCameraPermission', () => {
  it('answers the prompt as scripted', async () => {
    const camera = new FakeCameraPermission('prompt', 'denied');
    expect(await camera.request()).toBe('denied');
    expect(await camera.status()).toBe('denied');
    expect(camera.requests).toBe(1);
  });
});
