import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Request, Response } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Logger } from '../../application/ports/logger.js';
import { compressesResponse, createHttpApp } from './create-http-app.js';

/**
 * #362: `/media/*` serves the landing videos and images from the Render disk with the same
 * origin as the app. The allowlist, traversal rejection and Range support are the whole security
 * story of a static mount, so each one has a test here.
 *
 * Every fixture is a tiny file in a throwaway directory: no media is committed to the repository.
 */
const VIDEO_BYTES = 2_048;
const base = mkdtempSync(join(tmpdir(), 'al-tiro-media-static-'));
const mediaRoot = join(base, 'media');
const pwaDist = join(base, 'pwa');
const landing = join(mediaRoot, 'landing');
/** A file just outside MEDIA_PATH: a traversal attempt must never read it. */
const outsidePath = join(base, 'al-tiro.db');
const logger: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

const files = [
  'al-tiro.mp4',
  'codi.webm',
  'al-tiro.jpg',
  'foto.jpeg',
  'arte.webp',
  'al-tiro.es.vtt',
  'CLIP.MP4',
  '.oculto.mp4',
  'x.exe',
];
for (const file of files) {
  mkdirSync(landing, { recursive: true });
  writeFileSync(join(landing, file), Buffer.alloc(VIDEO_BYTES, 0x2a));
}
mkdirSync(pwaDist, { recursive: true });
writeFileSync(join(pwaDist, 'index.html'), '<!doctype html><title>Al Tiro</title>');
writeFileSync(outsidePath, 'database-bytes');

interface RawResponse {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: Buffer;
}

/** A raw request: `fetch` normalises `..` in the URL, so traversal has to be sent verbatim. */
function rawGet(port: number, path: string, headers: Record<string, string> = {}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    httpRequest({ host: '127.0.0.1', port, path, method: 'GET', headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () =>
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(chunks),
        }),
      );
    })
      .on('error', reject)
      .end();
  });
}

const errorCode = (body: Buffer): string | undefined =>
  (JSON.parse(body.toString('utf8')) as { error?: { code?: string } }).error?.code;

describe('serving MEDIA_PATH under /media (#362)', () => {
  let port = 0;
  let url = '';
  let stop: () => Promise<void> = async () => undefined;

  beforeAll(async () => {
    const app = createHttpApp({
      clock: { now: () => new Date(0) },
      adapters: 'fake',
      logger,
      pwa: { distPath: pwaDist },
      media: { rootPath: mediaRoot },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    port = (server.address() as AddressInfo).port;
    url = `http://127.0.0.1:${port}`;
    stop = () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      });
  });
  afterAll(() => stop());

  it('serves an allowed file with the day-long cache and its real content type', async () => {
    const response = await fetch(`${url}/media/landing/al-tiro.mp4`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('video/mp4');
    // Media is immutable enough for a day: replacing a file keeps the same URL.
    expect(response.headers.get('cache-control')).toBe('public, max-age=86400');
    expect((await response.arrayBuffer()).byteLength).toBe(VIDEO_BYTES);
  });

  it('serves every allowed extension, case-insensitively', async () => {
    for (const file of [
      'al-tiro.mp4',
      'codi.webm',
      'al-tiro.jpg',
      'foto.jpeg',
      'arte.webp',
      'al-tiro.es.vtt',
      'CLIP.MP4',
    ]) {
      const response = await fetch(`${url}/media/landing/${file}`);
      expect(response.status, file).toBe(200);
      expect(response.headers.get('cache-control'), file).toBe('public, max-age=86400');
    }
  });

  it('answers 206 with Content-Range to a Range request, so a video seeks without downloading it', async () => {
    const partial = await rawGet(port, '/media/landing/al-tiro.mp4', { range: 'bytes=0-9' });
    expect(partial.status).toBe(206);
    expect(partial.headers['content-range']).toBe(`bytes 0-9/${VIDEO_BYTES}`);
    expect(partial.headers['content-length']).toBe('10');
    expect(partial.body).toHaveLength(10);
    expect(partial.headers['accept-ranges']).toBe('bytes');

    const tail = await rawGet(port, '/media/landing/al-tiro.mp4', { range: 'bytes=2040-2047' });
    expect(tail.status).toBe(206);
    expect(tail.headers['content-range']).toBe(`bytes 2040-2047/${VIDEO_BYTES}`);
    expect(tail.body).toHaveLength(8);
  });

  it('rejects path traversal with the contract 404: never the database, never the PWA shell', async () => {
    for (const path of [
      '/media/../al-tiro.db',
      '/media/..%2Fal-tiro.db',
      '/media/landing/..%2F..%2Fal-tiro.db',
    ]) {
      const response = await rawGet(port, path, { accept: 'text/html' });
      expect(response.status, path).toBe(404);
      expect(String(response.headers['content-type']), path).toContain('application/json');
      expect(errorCode(response.body), path).toBe('not-found');
      expect(response.body.toString('utf8'), path).not.toContain('database-bytes');
      expect(response.body.toString('utf8'), path).not.toContain('<!doctype html>');
    }
  });

  it('rejects a dotfile even when it exists', async () => {
    const response = await rawGet(port, '/media/landing/.oculto.mp4', { accept: 'text/html' });
    expect(response.status).toBe(404);
    expect(errorCode(response.body)).toBe('not-found');
  });

  it('rejects a disallowed extension even when the file exists', async () => {
    const response = await rawGet(port, '/media/landing/x.exe', { accept: 'text/html' });
    expect(response.status).toBe(404);
    expect(String(response.headers['content-type'])).toContain('application/json');
    expect(errorCode(response.body)).toBe('not-found');
  });

  it('answers 404 for a missing media file instead of the PWA shell', async () => {
    const response = await rawGet(port, '/media/landing/no-existe.mp4', { accept: 'text/html' });
    expect(response.status).toBe(404);
    expect(String(response.headers['content-type'])).toContain('application/json');
    expect(errorCode(response.body)).toBe('not-found');
  });

  it('does not compress a video response, even when the client accepts gzip', async () => {
    const response = await rawGet(port, '/media/landing/al-tiro.mp4', { 'accept-encoding': 'gzip' });
    expect(response.status).toBe(200);
    // Videos are already compressed and a transformed body would break seeking/Range.
    expect(response.headers['content-encoding']).toBeUndefined();
    expect(response.body).toHaveLength(VIDEO_BYTES);
  });

  it('does not compress the 206 of a Range request either', async () => {
    const response = await rawGet(port, '/media/landing/al-tiro.mp4', {
      'accept-encoding': 'gzip',
      range: 'bytes=0-99',
    });
    expect(response.status).toBe(206);
    expect(response.headers['content-encoding']).toBeUndefined();
  });
});

describe('compression filter (#362)', () => {
  const request = { headers: { 'accept-encoding': 'gzip' } } as unknown as Request;
  const response = (contentType: string | undefined): Response =>
    ({ getHeader: () => contentType }) as unknown as Response;

  it('leaves video responses out of compression', () => {
    for (const type of ['video/mp4', 'video/webm', 'video/mp4; charset=binary']) {
      expect(compressesResponse(request, response(type)), type).toBe(false);
    }
  });

  it('keeps Server-Sent Events uncompressed and still compresses text', () => {
    expect(compressesResponse(request, response('text/event-stream; charset=utf-8'))).toBe(false);
    expect(compressesResponse(request, response('application/json'))).toBe(true);
    expect(compressesResponse(request, response('text/html; charset=utf-8'))).toBe(true);
  });
});

describe('/media is not mounted without MEDIA_PATH (#362)', () => {
  it('falls through to the normal app instead of serving a file', async () => {
    const app = createHttpApp({
      clock: { now: () => new Date(0) },
      adapters: 'fake',
      logger,
      pwa: { distPath: pwaDist },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const response = await rawGet(port, '/media/landing/al-tiro.mp4', { accept: 'text/html' });
      // No static mount: the request reaches the normal app (the SPA fallback here), never the
      // fixture file the same URL serves when MEDIA_PATH is configured.
      expect(response.body.byteLength).not.toBe(VIDEO_BYTES);
      expect(response.body.toString('utf8')).toContain('<!doctype html>');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
