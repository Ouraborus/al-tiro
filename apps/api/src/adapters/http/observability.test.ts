import { AsyncLocalStorage } from 'node:async_hooks';
import type { AddressInfo } from 'node:net';
import express, { type Express } from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import type { Logger } from '../../application/ports/logger.js';
import { requestObservability } from './observability.js';

interface Entry {
  readonly level: string;
  readonly message: string;
  readonly context: Record<string, unknown>;
}

/**
 * A logger with the request-context behaviour the middleware relies on. Kept local instead of
 * importing the JSON adapter: the boundary rules do not let one adapter's tests reach another.
 */
interface RecordingLogger extends Logger {
  readonly entries: Entry[];
}

function recordingLogger(): RecordingLogger {
  const entries: Entry[] = [];
  const ambient = new AsyncLocalStorage<Record<string, unknown>>();
  const make = (level: string, message: string, context: Record<string, unknown> = {}) =>
    entries.push({ level, message, context: { ...(ambient.getStore() ?? {}), ...context } });
  return {
    entries,
    info: (message, context) => make('info', message, context),
    warn: (message, context) => make('warn', message, context),
    error: (message, context) => make('error', message, context),
    withContext: <T>(context: Record<string, unknown>, fn: () => T): T =>
      ambient.run({ ...(ambient.getStore() ?? {}), ...context }, fn),
  };
}

/** Boots the middleware alone plus a couple of route patterns, like `create-http-app.ts` does. */
async function boot(): Promise<{
  baseUrl: string;
  logger: RecordingLogger;
  stop: () => Promise<void>;
  app: Express;
}> {
  const logger = recordingLogger();
  const app = express();
  app.use(requestObservability({ logger, adapters: 'fake' }));
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/v1/sessions/:sessionId/cart', (_req, res) => {
    res.json({ lines: [] });
  });
  app.post('/v1/sessions/:sessionId/cart/items', (_req, res) => {
    res.status(201).json({ ok: true });
  });
  app.get('/v1/async', async (_req, res) => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    logger.info('inside async route');
    res.json({ ok: true });
  });
  app.get('/boom', () => {
    throw new Error('kaboom');
  });
  // Express recognises error handlers by arity, so `_next` must stay.
  app.use(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    (error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({ error: error.message });
    },
  );
  const server = await new Promise<ReturnType<Express['listen']>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return {
    app,
    logger,
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const requestLines = (logger: RecordingLogger) =>
  logger.entries.filter((entry) => entry.message === 'request');

describe('requestObservability', () => {
  let stop: () => Promise<void> = () => Promise.resolve();
  afterEach(async () => {
    await stop();
  });

  it('writes exactly one line per request with the route pattern, status and duration', async () => {
    const booted = await boot();
    stop = booted.stop;

    const res = await fetch(`${booted.baseUrl}/v1/sessions/session-secret-1/cart?phone=5512345678`);
    expect(res.status).toBe(200);

    const lines = requestLines(booted.logger);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.context).toMatchObject({
      requestId: expect.stringMatching(/^[A-Za-z0-9._-]{8,64}$/),
      method: 'GET',
      route: '/v1/sessions/:sessionId/cart',
      status: 200,
      durationMs: expect.any(Number),
      adapters: 'fake',
    });
    expect(lines[0]?.context['durationMs']).toBeGreaterThanOrEqual(0);
    expect(res.headers.get('x-request-id')).toBe(lines[0]?.context['requestId']);

    // The pattern replaces the ids and the query string never reaches the log.
    const serialized = JSON.stringify(booted.logger.entries);
    expect(serialized).not.toContain('session-secret-1');
    expect(serialized).not.toContain('5512345678');
  });

  it('does not log bodies, authorization headers or other personal data', async () => {
    const booted = await boot();
    stop = booted.stop;

    await fetch(`${booted.baseUrl}/v1/sessions/session-secret-2/cart/items`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer super-secret-token',
      },
      body: JSON.stringify({ barcode: '7501055901425', phone: '5512345678' }),
    });

    const serialized = JSON.stringify(booted.logger.entries);
    for (const secret of ['super-secret-token', '5512345678', '7501055901425', 'session-secret-2']) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('labels unmatched API paths and non-API paths without logging the raw path', async () => {
    const booted = await boot();
    stop = booted.stop;

    const apiMiss = await fetch(`${booted.baseUrl}/v1/sessions/raw-id-999/unknown`);
    expect(apiMiss.status).toBe(404);
    const staticMiss = await fetch(`${booted.baseUrl}/carrito`);
    expect(staticMiss.status).toBe(404);

    const lines = requestLines(booted.logger);
    expect(lines.map((line) => line.context['route'])).toEqual(['<unmatched>', '<static>']);
    expect(JSON.stringify(booted.logger.entries)).not.toContain('raw-id-999');
  });

  it('logs the status of a failed request and keeps the request id in downstream lines', async () => {
    const booted = await boot();
    stop = booted.stop;

    const res = await fetch(`${booted.baseUrl}/boom`);
    expect(res.status).toBe(500);
    const requestId = res.headers.get('x-request-id');

    const line = requestLines(booted.logger).at(-1);
    expect(line?.context).toMatchObject({ route: '/boom', status: 500, requestId });

    // A line written deep in the request inherits the request id (#171) so support can correlate.
    await fetch(`${booted.baseUrl}/v1/async`);
    const inside = booted.logger.entries.find((entry) => entry.message === 'inside async route');
    expect(inside?.context['requestId']).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    const asyncLine = requestLines(booted.logger).at(-1);
    expect(inside?.context['requestId']).toBe(asyncLine?.context['requestId']);
  });
});
