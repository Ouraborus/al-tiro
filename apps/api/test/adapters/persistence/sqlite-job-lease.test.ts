import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJobRunRegistry } from '../../../src/adapters/observability/job-run-registry.js';
import { openSqliteDatabase } from '../../../src/adapters/persistence/sqlite/sqlite-database.js';
import { SqliteJobLease } from '../../../src/adapters/persistence/sqlite/sqlite-global-invoices.js';
import { startRecurring, type RecurringTask } from '../../../src/main/scheduler.js';

/**
 * The real lease adapter with two scheduler instances over one database file (#221, ADR-0017
 * phase 3). A controllable clock stands in for two processes ticking at the same instant; the two
 * `DatabaseSync` handles make the SQLite writes go through the same file, as two instances would.
 */
const JOB = 'reconcile-payments';
const T0 = new Date('2026-12-03T07:00:00.000Z');
const LEASE_TTL_MS = 60_000;

interface SchedulerInstance {
  readonly task: RecurringTask;
  readonly jobRuns: InMemoryJobRunRegistry;
  readonly errors: unknown[];
}

describe('SqliteJobLease with two scheduler instances (#221)', () => {
  const dirs: string[] = [];
  const databases: DatabaseSync[] = [];
  afterEach(() => {
    for (const database of databases.splice(0)) {
      try {
        database.close();
      } catch {
        // The test already closed it (e.g. after a failed assertion).
      }
    }
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** Two connections to one database file: the closest in-process stand-in for two API instances. */
  const openPair = (): { first: SqliteJobLease; second: SqliteJobLease } => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-lease-'));
    dirs.push(dir);
    const path = join(dir, 'al-tiro.db');
    const firstDatabase = openSqliteDatabase(path);
    const secondDatabase = openSqliteDatabase(path);
    databases.push(firstDatabase, secondDatabase);
    return { first: new SqliteJobLease(firstDatabase), second: new SqliteJobLease(secondDatabase) };
  };

  const instance = (
    owner: string,
    lease: SqliteJobLease,
    run: () => Promise<unknown>,
    now: () => Date,
  ): SchedulerInstance => {
    const jobRuns = new InMemoryJobRunRegistry();
    const errors: unknown[] = [];
    const task = startRecurring({
      everyMs: 15_000,
      name: JOB,
      lease,
      owner,
      ttlMs: LEASE_TTL_MS,
      run,
      onError: (error) => errors.push(error),
      onRun: (report) => jobRuns.record(report),
      now,
      timers: { setInterval: () => 0, clearInterval: () => undefined },
    });
    return { task, jobRuns, errors };
  };

  const controllableClock = (start: Date) => {
    let current = start;
    return {
      now: () => current,
      advance: (ms: number) => {
        current = new Date(current.getTime() + ms);
      },
    };
  };

  it('runs one tick per window across two owners and reports the loser as skipped', async () => {
    const { first, second } = openPair();
    let finishRun: () => void = () => undefined;
    let markRunStarted: () => void = () => undefined;
    const runStarted = new Promise<void>((resolve) => {
      markRunStarted = resolve;
    });
    const winnerRun = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRun = resolve;
          markRunStarted();
        }),
    );
    const loserRun = vi.fn(() => Promise.resolve());
    const now = () => T0;
    const winner = instance('api-a', first, winnerRun, now);
    const loser = instance('api-b', second, loserRun, now);

    const inFlight = winner.task.trigger();
    await runStarted; // the winner holds the lease and its run is in flight
    await expect(loser.task.trigger()).resolves.toBeUndefined();

    expect(loserRun).not.toHaveBeenCalled();
    expect(loser.jobRuns.snapshot()[0]).toMatchObject({
      job: JOB,
      outcome: 'skipped',
      instanceId: 'api-b',
    });

    finishRun();
    await inFlight;
    expect(winnerRun).toHaveBeenCalledTimes(1);
    expect(winner.jobRuns.snapshot()[0]).toMatchObject({ outcome: 'ran', instanceId: 'api-a' });

    // The winner released in `finally`: the loser runs on the next tick, not concurrently.
    await loser.task.trigger();
    expect(loserRun).toHaveBeenCalledTimes(1);
    expect(loser.jobRuns.snapshot()[0]).toMatchObject({ outcome: 'ran', instanceId: 'api-b' });
  });

  it('takes over the lease of a crashed instance once it expires', async () => {
    const { first, second } = openPair();
    const clock = controllableClock(T0);
    // A crashed instance acquired and never released: only expiry can free the job.
    expect(await first.acquire(JOB, 'api-crashed', clock.now(), LEASE_TTL_MS)).toBe(true);

    const run = vi.fn(() => Promise.resolve());
    const survivor = instance('api-b', second, run, clock.now);

    await survivor.task.trigger();
    expect(run).not.toHaveBeenCalled();
    expect(survivor.jobRuns.snapshot()[0]).toMatchObject({ outcome: 'skipped' });

    clock.advance(LEASE_TTL_MS + 1);
    await survivor.task.trigger();
    expect(run).toHaveBeenCalledTimes(1);
    expect(survivor.jobRuns.snapshot()[0]).toMatchObject({ outcome: 'ran', instanceId: 'api-b' });
  });

  it('releases after a failed run so the other owner runs on the next tick', async () => {
    const { first, second } = openPair();
    const now = () => T0;
    const failingRun = vi.fn(() => Promise.reject(new Error('provider down')));
    const failing = instance('api-a', first, failingRun, now);

    await failing.task.trigger();
    expect(failing.errors).toHaveLength(1);
    expect(failing.jobRuns.snapshot()[0]).toMatchObject({
      outcome: 'failed',
      instanceId: 'api-a',
      detail: 'provider down',
    });

    const healthyRun = vi.fn(() => Promise.resolve());
    const healthy = instance('api-b', second, healthyRun, now);
    await healthy.task.trigger();
    expect(healthyRun).toHaveBeenCalledTimes(1);
    expect(healthy.jobRuns.snapshot()[0]).toMatchObject({ outcome: 'ran', instanceId: 'api-b' });
  });
});
