import type { Express } from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEMO_STORE, aRequestedCheckout } from '@al-tiro/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { startRecurring } from '../../src/main/scheduler.js';

const fixedClock = { now: () => new Date('2026-12-01T12:00:00.000Z') };

const listen = async (app: Express): Promise<{ server: Server; baseUrl: string }> => {
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return { server, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

const close = (server: Server): Promise<void> =>
  new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));

describe('GET /health', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const { app } = composeApp(loadConfig({}), {
      clock: fixedClock,
      logger: new MemoryLogger(),
      instanceId: 'instance-health-test',
    });
    ({ server, baseUrl } = await listen(app));
  });

  afterAll(async () => {
    await close(server);
  });

  it('reports the service as healthy using the injected clock', async () => {
    const res = await fetch(`${baseUrl}/health`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: 'ok',
      service: 'al-tiro-api',
      build: 'unknown',
      instanceId: 'instance-health-test',
      adapters: 'fake',
      webhook: null,
      database: 'memory',
      secrets: 'memory',
      payments: { needsReview: 0 },
      startedAt: '2026-12-01T12:00:00.000Z',
      counters: {
        checkoutsCreated: 0,
        chargesRequested: 0,
        webhooksAccepted: 0,
        webhooksDuplicate: 0,
        webhooksRejected: 0,
        webhooksIgnored: 0,
        settlementsNeedsReview: 0,
        reconciliationsRun: 0,
        reconciliationsFailed: 0,
      },
      // Before the first tick: the array is present, not missing, and the process id is reported.
      jobs: [],
      time: '2026-12-01T12:00:00.000Z',
    });
  });

  it('reports the last run of a scheduled job with its instance and timing (#221)', async () => {
    const repositories = inMemoryRepositories();
    const composed = composeApp(loadConfig({}), {
      clock: fixedClock,
      logger: new MemoryLogger(),
      repositories,
      instanceId: 'api-test',
    });
    const task = startRecurring({
      everyMs: 60_000,
      name: 'reconcile-payments',
      lease: repositories.jobLeases,
      owner: composed.instanceId,
      ttlMs: 60_000,
      run: () => Promise.resolve(),
      onError: () => undefined,
      onRun: (report) => composed.jobRuns.record(report),
      now: fixedClock.now,
    });
    await task.trigger();
    task.stop();

    const { server, baseUrl } = await listen(composed.app);
    const body = (await (await fetch(`${baseUrl}/health`)).json()) as Record<string, unknown>;
    await close(server);

    expect(body['instanceId']).toBe('api-test');
    expect(body['jobs']).toEqual([
      {
        job: 'reconcile-payments',
        outcome: 'ran',
        instanceId: 'api-test',
        startedAt: '2026-12-01T12:00:00.000Z',
        finishedAt: '2026-12-01T12:00:00.000Z',
        durationMs: 0,
        detail: null,
      },
    ]);
  });

  it('reports a skipped tick when another instance holds the lease (#221)', async () => {
    const repositories = inMemoryRepositories();
    const t0 = fixedClock.now();
    const composed = composeApp(loadConfig({}), {
      clock: fixedClock,
      logger: new MemoryLogger(),
      repositories,
      instanceId: 'api-b',
    });
    // Instance A owns the maintenance lease; B must report the skip and never call the work.
    expect(await repositories.jobLeases.acquire('maintenance', 'api-a', t0, 30 * 60_000)).toBe(true);
    const run = vi.fn(() => Promise.resolve());
    const task = startRecurring({
      everyMs: 60_000,
      name: 'maintenance',
      lease: repositories.jobLeases,
      owner: composed.instanceId,
      ttlMs: 30 * 60_000,
      run,
      onError: () => undefined,
      onRun: (report) => composed.jobRuns.record(report),
      now: fixedClock.now,
    });
    await task.trigger();
    task.stop();

    const { server, baseUrl } = await listen(composed.app);
    const body = (await (await fetch(`${baseUrl}/health`)).json()) as Record<string, unknown>;
    await close(server);

    expect(run).not.toHaveBeenCalled();
    expect(body['jobs']).toEqual([
      {
        job: 'maintenance',
        outcome: 'skipped',
        instanceId: 'api-b',
        startedAt: '2026-12-01T12:00:00.000Z',
        finishedAt: '2026-12-01T12:00:00.000Z',
        durationMs: 0,
        detail: null,
      },
    ]);
  });

  it('counts the payments a human must reconcile, without leaking who they belong to (#180)', async () => {
    const repos = inMemoryRepositories();
    await repos.checkouts.save(
      aRequestedCheckout().markNeedsReview({
        reason: 'amount-mismatch',
        outcome: 'paid',
        now: new Date('2026-12-01T11:55:00.000Z'),
      }),
    );
    const { app } = composeApp(loadConfig({}), {
      clock: fixedClock,
      logger: new MemoryLogger(),
      repositories: repos,
    });
    const { server, baseUrl } = await listen(app);
    const body = (await (await fetch(`${baseUrl}/health`)).json()) as Record<string, unknown>;
    await close(server);

    expect(body['payments']).toEqual({ needsReview: 1 });
    // The counter is an integer for monitors: no checkout, store or shopper data in `/health`.
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(DEMO_STORE);
    expect(serialized).not.toContain('amount-mismatch');
    expect(serialized).not.toContain('@');
  });

  it('says whether the data lives on a file, so a deploy that forgot DATABASE_PATH is visible', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-health-'));
    const { app } = composeApp(loadConfig({ DATABASE_PATH: join(dir, 'al-tiro.db') }), {
      clock: fixedClock,
      logger: new MemoryLogger(),
    });
    const { server, baseUrl } = await listen(app);
    const body = (await (await fetch(`${baseUrl}/health`)).json()) as Record<string, unknown>;
    await close(server);
    rmSync(dir, { recursive: true, force: true });

    expect(body['database']).toBe('file');
  });

  it('does not advertise the framework and answers unknown routes with the error contract', async () => {
    const res = await fetch(`${baseUrl}/nope`);
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      error: { code: 'not-found', message: 'No such endpoint' },
    });
  });
});

describe('GET /health with the real payment provider', () => {
  const productionEnv = (webhookSecret: string): NodeJS.ProcessEnv => ({
    ADAPTERS: 'production',
    PEY_API_KEY: 'test-api-key-0123456789',
    PEY_WEBHOOK_SECRET: webhookSecret,
    RECEIPT_HMAC_SECRET: 'test-receipt-secret-0123456789-abcdef',
    STAFF_TOKENS: 'store-demo:test-staff-token',
    // Production boots only with the encrypted merchant-secret store (#177).
    SECRETS_MASTER_KEY: Buffer.alloc(32, 5).toString('base64'),
  });
  const production = (webhookSecret: string) => loadConfig(productionEnv(webhookSecret));

  it('reports a placeholder webhook secret without leaking it', async () => {
    const logger = new MemoryLogger();
    const { app } = composeApp(production('whsec_temporal'), { clock: fixedClock, logger });
    const { server, baseUrl } = await listen(app);

    const body = (await (await fetch(`${baseUrl}/health`)).json()) as Record<string, unknown>;
    await close(server);

    expect(body['webhook']).toBe('placeholder');
    expect(JSON.stringify(body)).not.toContain('temporal');
    expect(logger.entries.some((e) => e.message.includes('webhook secret'))).toBe(true);
  });

  it('says when merchant credentials can be stored encrypted', async () => {
    const { app } = composeApp(
      loadConfig({
        ...productionEnv('whsec_MDEyMzQ1Njc4OWFiY2RlZmdoaWprbG1u'),
        SECRETS_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
        SECRETS_MASTER_KEY_ID: 'k1',
      }),
      { clock: fixedClock, logger: new MemoryLogger() },
    );
    const { server, baseUrl } = await listen(app);
    const body = (await (await fetch(`${baseUrl}/health`)).json()) as Record<string, unknown>;
    await close(server);

    expect(body['secrets']).toBe('encrypted');
  });

  it('reports a usable secret as ok', async () => {
    const { app } = composeApp(production('whsec_MDEyMzQ1Njc4OWFiY2RlZmdoaWprbG1u'), {
      clock: fixedClock,
      logger: new MemoryLogger(),
    });
    const { server, baseUrl } = await listen(app);
    const body = (await (await fetch(`${baseUrl}/health`)).json()) as Record<string, unknown>;
    await close(server);

    expect(body['webhook']).toBe('ok');
  });
});
