import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LandingVideosResponse } from '@al-tiro/contracts';
import { describe, expect, it } from 'vitest';
import { client, startTestServer } from './support.js';

/**
 * #362: the composition root must wire the landing media from `MEDIA_PATH` and, without it, keep
 * the public endpoint answering `[]`. The manifest is read per request so a video added to the
 * disk shows up without a redeploy.
 *
 * The media is a tiny file in a throwaway directory: no video is committed to the repository.
 */
function mediaFixture(): { readonly rootPath: string } {
  const base = mkdtempSync(join(tmpdir(), 'al-tiro-landing-'));
  const landing = join(base, 'landing');
  mkdirSync(landing, { recursive: true });
  writeFileSync(join(landing, 'al-tiro.mp4'), Buffer.alloc(2_048, 0x2a));
  writeFileSync(join(landing, 'al-tiro.jpg'), Buffer.alloc(1_024, 0x2a));
  writeFileSync(
    join(landing, 'videos.json'),
    JSON.stringify([{ title: 'Al Tiro en 90 segundos', file: 'al-tiro.mp4', poster: 'al-tiro.jpg' }]),
  );
  return { rootPath: base };
}

describe('landing videos with no MEDIA_PATH (#362)', () => {
  it('answers [] with the short cache instead of a missing-endpoint 404', async () => {
    const server = await startTestServer();
    try {
      const response = await client(server.baseUrl).get('/v1/landing/videos');
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('public, max-age=300');
      expect(LandingVideosResponse.parse(response.body)).toEqual([]);
    } finally {
      await server.stop();
    }
  });
});

describe('landing videos on the persistent disk (#362)', () => {
  it('serves the manifest entries and streams the file with Range support', async () => {
    const { rootPath } = mediaFixture();
    const server = await startTestServer({ MEDIA_PATH: rootPath });
    try {
      const response = await client(server.baseUrl).get('/v1/landing/videos');
      expect(response.status).toBe(200);
      expect(LandingVideosResponse.parse(response.body)).toEqual([
        {
          title: 'Al Tiro en 90 segundos',
          src: '/media/landing/al-tiro.mp4',
          poster: '/media/landing/al-tiro.jpg',
          captions: null,
        },
      ]);

      const partial = await fetch(`${server.baseUrl}/media/landing/al-tiro.mp4`, {
        headers: { range: 'bytes=0-9' },
      });
      expect(partial.status).toBe(206);
      expect(partial.headers.get('content-range')).toBe('bytes 0-9/2048');
      expect((await partial.arrayBuffer()).byteLength).toBe(10);
    } finally {
      await server.stop();
    }
  });

  it('degrades an invalid manifest to [] with one warning, never a 500', async () => {
    const { rootPath } = mediaFixture();
    const server = await startTestServer({ MEDIA_PATH: rootPath });
    try {
      writeFileSync(join(rootPath, 'landing', 'videos.json'), '[{ "title": "Escapa", "file": "../x.mp4" }]');
      const first = await client(server.baseUrl).get('/v1/landing/videos');
      const second = await client(server.baseUrl).get('/v1/landing/videos');
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(first.body).toEqual([]);
      expect(second.body).toEqual([]);
      expect(server.logger.entries.filter((entry) => entry.level === 'warn')).toHaveLength(1);
    } finally {
      await server.stop();
    }
  });
});
