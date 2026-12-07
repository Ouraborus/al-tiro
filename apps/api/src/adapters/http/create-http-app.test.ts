import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Logger } from '../../application/ports/logger.js';
import { createHttpApp } from './create-http-app.js';

interface RawResponse {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: Buffer;
}

/**
 * A raw HTTP GET: `fetch` transparently decompresses and hides the encoding, so the compression
 * tests need the bytes and headers exactly as they travel.
 */
const rawGet = (url: string, headers: Record<string, string> = {}): Promise<RawResponse> =>
  new Promise((resolve, reject) => {
    httpRequest(url, { headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }),
      );
    })
      .on('error', reject)
      .end();
  });

describe('createHttpApp', () => {
  const entries: { level: string; message: string; context: Record<string, unknown> }[] = [];
  // A minimal logger with the request context behaviour the middleware relies on.
  let ambient: Record<string, unknown> = {};
  const logger: Logger = {
    info: (message, context = {}) =>
      entries.push({ level: 'info', message, context: { ...ambient, ...context } }),
    warn: (message, context = {}) =>
      entries.push({ level: 'warn', message, context: { ...ambient, ...context } }),
    error: (message, context = {}) =>
      entries.push({ level: 'error', message, context: { ...ambient, ...context } }),
    withContext: <T>(context: Record<string, unknown>, fn: () => T): T => {
      const parent = ambient;
      ambient = { ...parent, ...context };
      try {
        return fn();
      } finally {
        ambient = parent;
      }
    },
  };
  const failing = Router()
    .get('/boom', () => {
      throw new Error('kaboom');
    })
    .post('/echo', (_req, res) => {
      res.json({ ok: true });
    })
    .get('/big', (_req, res) => {
      res.json({ blob: 'x'.repeat(4_096) });
    })
    .get('/v1/events', (_req, res) => {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
      });
      // Large enough that the size threshold alone cannot explain why it is not compressed.
      res.write(`event: ping\ndata: {"pad":"${'x'.repeat(8_192)}"}\n\n`);
      res.end();
    });
  const app = createHttpApp({
    clock: { now: () => new Date(0) },
    adapters: 'fake',
    logger,
    routers: [failing],
    allowedOrigins: ['https://pwa.example'],
  });
  let base = '';
  let close: () => void = () => undefined;

  beforeAll(async () => {
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(() => close());

  it('allows the PWA origin (CORS) and answers preflight requests', async () => {
    const preflight = await fetch(`${base}/v1/anything`, {
      method: 'OPTIONS',
      headers: { origin: 'https://pwa.example' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://pwa.example');

    const other = await fetch(`${base}/health`, { headers: { origin: 'https://evil.example' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('turns unexpected errors into the internal-error contract and logs them with the request id', async () => {
    const res = await fetch(`${base}/boom`);
    expect(res.status).toBe(500);
    const requestId = res.headers.get('x-request-id');
    expect(requestId).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    expect(await res.json()).toEqual({
      error: { code: 'internal-error', message: 'Unexpected error', requestId },
    });
    // The error line is followed by the request line: both are correlated by the request id.
    expect(entries.findLast((entry) => entry.level === 'error')).toMatchObject({
      level: 'error',
      context: { route: '/boom', error: 'kaboom', requestId },
    });
  });

  it('puts the request id on every API response and a line in the logs', async () => {
    const res = await fetch(`${base}/v1/nothing-here`);
    const requestId = res.headers.get('x-request-id');
    expect(requestId).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    // The error body repeats it: that is what the PWA shows and copies for support.
    expect(await res.json()).toMatchObject({ error: { requestId } });

    const line = entries.findLast((entry) => entry.message === 'request');
    expect(line?.context).toMatchObject({
      requestId,
      method: 'GET',
      route: '<unmatched>',
      status: 404,
      durationMs: expect.any(Number),
      adapters: 'fake',
    });
  });

  it('honours a well-formed client request id and replaces a malformed one', async () => {
    const kept = await fetch(`${base}/health`, { headers: { 'x-request-id': 'client-request-1234' } });
    expect(kept.headers.get('x-request-id')).toBe('client-request-1234');

    const replaced = await fetch(`${base}/health`, { headers: { 'x-request-id': 'bad id' } });
    expect(replaced.headers.get('x-request-id')).not.toBe('bad id');
    expect(replaced.headers.get('x-request-id')).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
  });

  it('answers 413 payload-too-large to a body over the 32 KB limit, without logging an error', async () => {
    const before = entries.length;
    const res = await fetch(`${base}/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ blob: 'x'.repeat(33 * 1024) }),
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({
      error: { code: 'payload-too-large', message: 'Request body is too large' },
    });
    expect(entries.slice(before).filter((e) => e.level === 'error')).toHaveLength(0);

    const small = await fetch(`${base}/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ blob: 'x' }),
    });
    expect(small.status).toBe(200);
  });

  it('logs exactly one line for a health check too, with its route pattern', async () => {
    const before = entries.length;
    const res = await fetch(`${base}/health`);
    const requestId = res.headers.get('x-request-id');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const lines = entries.slice(before).filter((entry) => entry.message === 'request');
    expect(lines).toHaveLength(1);
    expect(lines[0]?.context).toMatchObject({ route: '/health', status: 200, requestId });
  });

  it('sets nosniff on every response', async () => {
    expect((await fetch(`${base}/health`)).headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('sets the security headers on API responses, including error responses', async () => {
    for (const path of ['/health', '/v1/nothing-here', '/boom']) {
      const res = await fetch(`${base}${path}`);
      expect(res.headers.get('referrer-policy'), path).toBe('strict-origin-when-cross-origin');
      expect(res.headers.get('permissions-policy'), path).toBe(
        'camera=(self), geolocation=(), microphone=()',
      );
      expect(res.headers.get('cross-origin-opener-policy'), path).toBe('same-origin-allow-popups');
      expect(res.headers.get('x-content-type-options'), path).toBe('nosniff');

      const csp = res.headers.get('content-security-policy') ?? '';
      for (const directive of [
        "default-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval' https://accounts.google.com",
        "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
        "img-src 'self' data:",
        "font-src 'self'",
        "connect-src 'self' https://accounts.google.com https://*.googleapis.com",
        'frame-src https://accounts.google.com',
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "object-src 'none'",
      ]) {
        expect(csp, `${path}: ${directive}`).toContain(directive);
      }
      // `wasm-unsafe-eval` only allows WebAssembly compilation (the ZXing scanner fallback), not
      // `eval`. Inline styles are allowed on purpose (#274, ADR-0018): Google's fallback button
      // ships an inline `<style>` and inline style attributes. Inline scripts stay forbidden.
      expect(csp).toContain("'wasm-unsafe-eval'");
      expect(csp).not.toContain("'unsafe-eval'");
      const directives = new Map(
        csp.split('; ').map((directive) => {
          const [name = '', ...values] = directive.split(' ');
          return [name, values] as const;
        }),
      );
      expect(directives.get('style-src'), path).toContain("'unsafe-inline'");
      expect(directives.get('script-src'), path).not.toContain("'unsafe-inline'");
    }
  });

  it('sends HSTS only when the request arrived over HTTPS', async () => {
    expect((await fetch(`${base}/health`)).headers.get('strict-transport-security')).toBeNull();

    const forwarded = await fetch(`${base}/health`, { headers: { 'x-forwarded-proto': 'https' } });
    expect(forwarded.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');

    const plain = await fetch(`${base}/health`, { headers: { 'x-forwarded-proto': 'http' } });
    expect(plain.headers.get('strict-transport-security')).toBeNull();
  });

  it('compresses large JSON bodies when the client accepts gzip', async () => {
    const compressed = await rawGet(`${base}/big`, { 'accept-encoding': 'gzip' });
    expect(compressed.status).toBe(200);
    expect(compressed.headers['content-encoding']).toBe('gzip');
    expect(String(compressed.headers['vary'])).toContain('Accept-Encoding');
    const decoded = JSON.parse(gunzipSync(compressed.body).toString('utf8')) as { blob: string };
    expect(decoded.blob).toHaveLength(4_096);

    // No negotiation: the same body travels uncompressed.
    const plain = await rawGet(`${base}/big`);
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(JSON.parse(plain.body.toString('utf8'))).toMatchObject({ blob: expect.any(String) });
  });

  it('leaves tiny bodies uncompressed (the 1 KB threshold)', async () => {
    const health = await rawGet(`${base}/health`, { 'accept-encoding': 'gzip' });
    expect(health.status).toBe(200);
    expect(health.headers['content-encoding']).toBeUndefined();
  });

  it('never compresses a Server-Sent Events stream, even when large and accepted', async () => {
    const events = await rawGet(`${base}/v1/events`, { 'accept-encoding': 'gzip' });
    expect(events.status).toBe(200);
    expect(events.headers['content-type']).toContain('text/event-stream');
    // Compression would buffer the stream and break live updates: no encoding at all.
    expect(events.headers['content-encoding']).toBeUndefined();
    expect(events.body.toString('utf8')).toContain('event: ping');
  });
});

describe('createHttpApp serving the built PWA', () => {
  const distPath = mkdtempSync(join(tmpdir(), 'al-tiro-pwa-'));
  mkdirSync(join(distPath, 'assets'));
  writeFileSync(join(distPath, 'index.html'), '<!doctype html><title>Al Tiro</title>');
  writeFileSync(
    join(distPath, 'assets', 'app-abc123.js'),
    `console.log("hola");\n${'// pad\n'.repeat(1_000)}`,
  );

  const logger: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const app = createHttpApp({
    clock: { now: () => new Date(0) },
    adapters: 'fake',
    logger,
    pwa: { distPath },
  });
  let base = '';
  let close: () => void = () => undefined;

  beforeAll(async () => {
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(() => close());

  it('serves the shell for the root and for client-side routes', async () => {
    for (const path of ['/', '/carrito', '/pagar']) {
      const response = await fetch(`${base}${path}`, { headers: { accept: 'text/html' } });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('Al Tiro');
      expect(response.headers.get('cache-control')).toBe('no-cache');
    }
  });

  it('caches hashed assets immutably', async () => {
    const response = await fetch(`${base}/assets/app-abc123.js`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('compresses static assets when the client accepts gzip', async () => {
    const asset = await rawGet(`${base}/assets/app-abc123.js`, { 'accept-encoding': 'gzip' });
    expect(asset.status).toBe(200);
    expect(asset.headers['content-encoding']).toBe('gzip');
    expect(String(asset.headers['vary'])).toContain('Accept-Encoding');
    expect(gunzipSync(asset.body).toString('utf8')).toContain('console.log("hola")');

    const plain = await rawGet(`${base}/assets/app-abc123.js`);
    expect(plain.headers['content-encoding']).toBeUndefined();
  });

  it('accepts a relative dist path, as written in the deploy config', async () => {
    const relativeApp = createHttpApp({
      clock: { now: () => new Date(0) },
      adapters: 'fake',
      logger,
      pwa: { distPath: relative(process.cwd(), distPath) },
    });
    const server = relativeApp.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      expect(await response.text()).toContain('Al Tiro');
    } finally {
      server.close();
    }
  });

  it('keeps API paths as JSON, even when unknown', async () => {
    const response = await fetch(`${base}/v1/does-not-exist`, { headers: { accept: 'text/html' } });
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('application/json');
  });

  it('carries the security headers on the shell, the SPA fallback and static assets', async () => {
    for (const path of ['/', '/index.html', '/carrito', '/assets/app-abc123.js']) {
      const response = await fetch(`${base}${path}`, { headers: { accept: 'text/html' } });
      expect(response.status, path).toBe(200);
      expect(response.headers.get('content-security-policy'), path).toContain("frame-ancestors 'none'");
      expect(response.headers.get('referrer-policy'), path).toBe('strict-origin-when-cross-origin');
      expect(response.headers.get('permissions-policy'), path).toBe(
        'camera=(self), geolocation=(), microphone=()',
      );
      expect(response.headers.get('cross-origin-opener-policy'), path).toBe('same-origin-allow-popups');
      expect(response.headers.get('x-content-type-options'), path).toBe('nosniff');
    }
  });
});
