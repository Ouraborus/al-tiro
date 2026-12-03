import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Logger } from '../../application/ports/logger.js';
import { createHttpApp } from './create-http-app.js';

describe('createHttpApp', () => {
  const entries: { level: string; context: Record<string, unknown> }[] = [];
  const logger: Logger = {
    info: (_m, context = {}) => entries.push({ level: 'info', context }),
    warn: (_m, context = {}) => entries.push({ level: 'warn', context }),
    error: (_m, context = {}) => entries.push({ level: 'error', context }),
  };
  const failing = Router()
    .get('/boom', () => {
      throw new Error('kaboom');
    })
    .post('/echo', (_req, res) => {
      res.json({ ok: true });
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

  it('turns unexpected errors into the internal-error contract and logs them', async () => {
    const res = await fetch(`${base}/boom`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: 'internal-error', message: 'Unexpected error' } });
    expect(entries.at(-1)).toMatchObject({
      level: 'error',
      context: { path: '/boom', error: 'kaboom' },
    });
  });

  it('answers 413 payload-too-large to a body over the 32 KB limit, without logging an error', async () => {
    const before = entries.length;
    const res = await fetch(`${base}/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ blob: 'x'.repeat(33 * 1024) }),
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({
      error: { code: 'payload-too-large', message: 'Request body is larger than 32 KB' },
    });
    expect(entries.slice(before).filter((e) => e.level === 'error')).toHaveLength(0);

    const small = await fetch(`${base}/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ blob: 'x' }),
    });
    expect(small.status).toBe(200);
  });

  it('sets nosniff on every response', async () => {
    expect((await fetch(`${base}/health`)).headers.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('createHttpApp serving the built PWA', () => {
  const distPath = mkdtempSync(join(tmpdir(), 'al-tiro-pwa-'));
  mkdirSync(join(distPath, 'assets'));
  writeFileSync(join(distPath, 'index.html'), '<!doctype html><title>Al Tiro</title>');
  writeFileSync(join(distPath, 'assets', 'app-abc123.js'), 'console.log("hola")');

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
});
