import type { AddressInfo } from 'node:net';
import { LandingVideosResponse } from '@al-tiro/contracts';
import { describe, expect, it } from 'vitest';
import type { LandingMedia } from '../../application/ports/landing-media.js';
import type { Logger } from '../../application/ports/logger.js';
import { createHttpApp } from './create-http-app.js';
import { landingRoutes } from './landing-routes.js';

const logger: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** Serves an app with only the landing router and returns its base URL. */
async function serve(media: LandingMedia): Promise<{ base: string; stop: () => Promise<void> }> {
  const app = createHttpApp({
    clock: { now: () => new Date(0) },
    adapters: 'fake',
    logger,
    routers: [landingRoutes(media)],
  });
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

const videos = [
  {
    title: 'Al Tiro en 90 segundos',
    src: '/media/landing/al-tiro.mp4',
    poster: '/media/landing/al-tiro.jpg',
    captions: '/media/landing/al-tiro.es.vtt',
  },
] as const;

describe('GET /v1/landing/videos (#362)', () => {
  it('answers the list as JSON with cache-control public, max-age=300', async () => {
    const server = await serve({ listVideos: async () => videos });
    try {
      const response = await fetch(`${server.base}/v1/landing/videos`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('application/json');
      // Short cache: replacing a video file needs no deploy, so the list may change without one.
      expect(response.headers.get('cache-control')).toBe('public, max-age=300');
      const body = (await response.json()) as unknown;
      expect(LandingVideosResponse.parse(body)).toEqual(videos);
    } finally {
      await server.stop();
    }
  });

  it('is anonymous: it answers without a session or cookie', async () => {
    const server = await serve({ listVideos: async () => [] });
    try {
      const response = await fetch(`${server.base}/v1/landing/videos`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([]);
    } finally {
      await server.stop();
    }
  });

  it('asks the port on every request, so a new video shows up without a redeploy', async () => {
    let calls = 0;
    const server = await serve({
      listVideos: async () => {
        calls += 1;
        return calls === 1 ? [] : videos;
      },
    });
    try {
      expect(await (await fetch(`${server.base}/v1/landing/videos`)).json()).toEqual([]);
      expect(await (await fetch(`${server.base}/v1/landing/videos`)).json()).toEqual(videos);
      expect(calls).toBe(2);
    } finally {
      await server.stop();
    }
  });
});
