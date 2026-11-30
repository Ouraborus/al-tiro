import type { AddressInfo } from 'node:net';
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
  const failing = Router().get('/boom', () => {
    throw new Error('kaboom');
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

  it('sets nosniff on every response', async () => {
    expect((await fetch(`${base}/health`)).headers.get('x-content-type-options')).toBe('nosniff');
  });
});
