import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { MountedLandingMedia } from '../../../src/adapters/media/mounted-landing-media.js';

/**
 * #362: the real `LandingMedia`. Media lives on the Render disk, `videos.json` is edited there by
 * hand and is re-read on every request (adding a video needs no deploy), so a typo in the manifest
 * must degrade to an empty section with one warning — never to an error.
 *
 * Fixtures are tiny files in a throwaway directory: no media is committed to the repository.
 */
const mediaRoot = (): string => mkdtempSync(join(tmpdir(), 'al-tiro-media-'));
const landingDir = (root: string): string => join(root, 'landing');

function writeManifest(root: string, body: unknown): void {
  mkdirSync(landingDir(root), { recursive: true });
  writeFileSync(
    join(landingDir(root), 'videos.json'),
    typeof body === 'string' ? body : JSON.stringify(body, null, 2),
  );
}

function writeMediaFile(root: string, name: string, bytes = 2_048): void {
  mkdirSync(landingDir(root), { recursive: true });
  writeFileSync(join(landingDir(root), name), Buffer.alloc(bytes, 0x2a));
}

function create(root: string, logger = new MemoryLogger()): MountedLandingMedia {
  return new MountedLandingMedia({ rootPath: root, logger });
}

const warnings = (logger: MemoryLogger) => logger.entries.filter((entry) => entry.level === 'warn');

describe('MountedLandingMedia (#362)', () => {
  it('lists the manifest entries whose video file exists, with the files that exist', async () => {
    const root = mediaRoot();
    writeMediaFile(root, 'al-tiro.mp4');
    writeMediaFile(root, 'al-tiro.jpg');
    writeMediaFile(root, 'al-tiro.es.vtt');
    writeMediaFile(root, 'codi.webm');
    writeManifest(root, [
      {
        title: 'Al Tiro en 90 segundos',
        file: 'al-tiro.mp4',
        poster: 'al-tiro.jpg',
        captions: 'al-tiro.es.vtt',
      },
      { title: 'Cómo pagar con CoDi', file: 'codi.webm' },
    ]);

    await expect(create(root).listVideos()).resolves.toEqual([
      {
        title: 'Al Tiro en 90 segundos',
        src: '/media/landing/al-tiro.mp4',
        poster: '/media/landing/al-tiro.jpg',
        captions: '/media/landing/al-tiro.es.vtt',
      },
      {
        title: 'Cómo pagar con CoDi',
        src: '/media/landing/codi.webm',
        poster: null,
        captions: null,
      },
    ]);
  });

  it('skips an entry whose video file is missing instead of failing the whole list', async () => {
    const root = mediaRoot();
    writeMediaFile(root, 'al-tiro.mp4');
    writeManifest(root, [
      { title: 'Presente', file: 'al-tiro.mp4' },
      { title: 'Todavía no subido', file: 'pendiente.mp4' },
    ]);

    const videos = await create(root).listVideos();
    expect(videos.map((video) => video.title)).toEqual(['Presente']);
  });

  it('nulls a poster or captions file that is listed but not on disk', async () => {
    const root = mediaRoot();
    writeMediaFile(root, 'al-tiro.mp4');
    writeManifest(root, [
      { title: 'Al Tiro', file: 'al-tiro.mp4', poster: 'falta.jpg', captions: 'falta.vtt' },
    ]);

    await expect(create(root).listVideos()).resolves.toEqual([
      {
        title: 'Al Tiro',
        src: '/media/landing/al-tiro.mp4',
        poster: null,
        captions: null,
      },
    ]);
  });

  it('answers [] and warns once per adapter when the manifest is missing', async () => {
    const root = mediaRoot();
    const logger = new MemoryLogger();
    const media = create(root, logger);

    await expect(media.listVideos()).resolves.toEqual([]);
    await expect(media.listVideos()).resolves.toEqual([]);
    // One line, not one per request: a deployment without media must not flood the logs.
    expect(warnings(logger)).toHaveLength(1);
    expect(warnings(logger)[0]?.message).toMatch(/videos\.json/);
    expect(warnings(logger)[0]?.context).toMatchObject({ path: join(landingDir(root), 'videos.json') });
  });

  it('answers [] and warns once when the manifest is not valid JSON', async () => {
    const root = mediaRoot();
    writeManifest(root, '{ not json');
    const logger = new MemoryLogger();
    const media = create(root, logger);

    await expect(media.listVideos()).resolves.toEqual([]);
    await expect(media.listVideos()).resolves.toEqual([]);
    expect(warnings(logger)).toHaveLength(1);
    expect(warnings(logger)[0]?.message).toMatch(/invalid/i);
  });

  it('answers [] and warns once when the manifest does not match the contract', async () => {
    const root = mediaRoot();
    // A traversal attempt in a hand-edited manifest is a contract error, never a file read.
    writeManifest(root, [{ title: 'Escapa', file: '../al-tiro.db' }]);
    const logger = new MemoryLogger();
    const media = create(root, logger);

    await expect(media.listVideos()).resolves.toEqual([]);
    await expect(media.listVideos()).resolves.toEqual([]);
    expect(warnings(logger)).toHaveLength(1);
    expect(warnings(logger)[0]?.message).toMatch(/invalid/i);
  });

  it('never serves a manifest entry that names a file outside MEDIA_PATH', async () => {
    const root = mediaRoot();
    // The file the manifest tries to reach exists outside the media root.
    writeFileSync(join(dirname(root), 'secreto.mp4'), Buffer.alloc(16, 0x2a));
    writeManifest(root, [{ title: 'Escapa', file: '../secreto.mp4' }]);

    await expect(create(root).listVideos()).resolves.toEqual([]);
  });

  it('re-reads the manifest on every call, so a new video needs no restart', async () => {
    const root = mediaRoot();
    const logger = new MemoryLogger();
    const media = create(root, logger);

    await expect(media.listVideos()).resolves.toEqual([]);
    writeMediaFile(root, 'nuevo.mp4');
    writeManifest(root, [{ title: 'Nuevo', file: 'nuevo.mp4' }]);

    await expect(media.listVideos()).resolves.toEqual([
      { title: 'Nuevo', src: '/media/landing/nuevo.mp4', poster: null, captions: null },
    ]);
    // The first, missing-manifest warning is not repeated once the manifest appears.
    expect(warnings(logger)).toHaveLength(1);
  });
});
