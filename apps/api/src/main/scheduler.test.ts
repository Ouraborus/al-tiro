import { describe, expect, it, vi } from 'vitest';
import type { JobLease } from '../application/ports/job-lease.js';
import type { JobRunReport } from '../application/ports/job-run-registry.js';
import { startRecurring, type RecurringTimers } from './scheduler.js';

/** Records the interval callback so a test can fire ticks by hand. */
function manualTimers(): RecurringTimers & { tick: () => void; cleared: boolean } {
  let callback: (() => void) | null = null;
  const timers = {
    tick: () => callback?.(),
    cleared: false,
    setInterval: (fn: () => void) => {
      callback = fn;
      return 1;
    },
    clearInterval: () => {
      timers.cleared = true;
      callback = null;
    },
  };
  return timers;
}

const noTimers: RecurringTimers = { setInterval: () => 1, clearInterval: () => undefined };

/** A run the test resolves by hand, to hold a tick in flight. */
function deferredRun(): {
  run: () => Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
} {
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { run: () => promise, resolve, reject };
}

describe('startRecurring', () => {
  it('runs one tick at a time: a second tick while the first is pending is ignored', async () => {
    const { run, resolve } = deferredRun();
    const work = vi.fn(run);
    const task = startRecurring({ everyMs: 15_000, run: work, onError: vi.fn(), timers: noTimers });

    const first = task.trigger();
    const second = task.trigger();
    expect(work).toHaveBeenCalledTimes(1);
    expect(task.running).toBe(true);

    resolve();
    await Promise.all([first, second]);
    expect(task.running).toBe(false);

    await task.trigger();
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('clears the guard after a failure and reports the error', async () => {
    const { run, reject } = deferredRun();
    const onError = vi.fn();
    const work = vi.fn(run);
    const task = startRecurring({ everyMs: 15_000, run: work, onError, timers: noTimers });

    const pending = task.trigger();
    reject(new Error('provider down'));
    await pending;

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'provider down' }));
    expect(task.running).toBe(false);

    // The next tick still runs: one failure never disables the schedule.
    await task.trigger();
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('fires runs on its interval and stops when asked', async () => {
    const timers = manualTimers();
    const work = vi.fn(() => Promise.resolve());
    const task = startRecurring({ everyMs: 15_000, run: work, onError: vi.fn(), timers });

    timers.tick();
    await new Promise((resolve) => setTimeout(resolve, 0)); // let the first run settle
    timers.tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(work).toHaveBeenCalledTimes(2);

    task.stop();
    expect(timers.cleared).toBe(true);
    expect(() => timers.tick()).not.toThrow();
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('uses the real (unref’d) timers when none are injected', () => {
    // A huge interval: the tick never fires in the test, only the unref'd timer is created and
    // then cleared. This covers the path `server.ts` uses in production.
    const task = startRecurring({ everyMs: 60 * 60_000, run: () => Promise.resolve(), onError: vi.fn() });
    expect(task.running).toBe(false);
    expect(() => task.stop()).not.toThrow();
  });
});

/** A lease double that records calls and answers whether the tick won. */
function aLease(acquired = true): {
  lease: JobLease;
  acquire: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
} {
  const acquire = vi.fn(async () => acquired);
  const release = vi.fn(async () => undefined);
  return { lease: { acquire, release }, acquire, release };
}

describe('startRecurring with a JobLease (#221)', () => {
  const t0 = new Date('2026-12-03T07:00:00.000Z');

  it('runs under the lease, releases it and reports that this instance ran', async () => {
    const { lease, acquire, release } = aLease();
    const work = vi.fn(() => Promise.resolve());
    const reports: JobRunReport[] = [];
    const task = startRecurring({
      everyMs: 15_000,
      name: 'reconcile-payments',
      lease,
      owner: 'api-1',
      ttlMs: 60_000,
      run: work,
      onError: vi.fn(),
      onRun: (report) => reports.push(report),
      now: () => t0,
      timers: noTimers,
    });

    await task.trigger();

    expect(work).toHaveBeenCalledTimes(1);
    expect(acquire).toHaveBeenCalledWith('reconcile-payments', 'api-1', t0, 60_000);
    expect(release).toHaveBeenCalledWith('reconcile-payments', 'api-1');
    expect(reports).toEqual([
      {
        job: 'reconcile-payments',
        outcome: 'ran',
        instanceId: 'api-1',
        startedAt: t0,
        finishedAt: t0,
        durationMs: 0,
        detail: null,
      },
    ]);
  });

  it('skips the tick and reports it when another owner holds a live lease', async () => {
    const { lease, release } = aLease(false);
    const work = vi.fn(() => Promise.resolve());
    const reports: JobRunReport[] = [];
    const task = startRecurring({
      everyMs: 15_000,
      name: 'maintenance',
      lease,
      owner: 'api-2',
      ttlMs: 30 * 60_000,
      run: work,
      onError: vi.fn(),
      onRun: (report) => reports.push(report),
      now: () => t0,
      timers: noTimers,
    });

    await task.trigger();

    // The work never runs and nothing is released: the lease belongs to the other instance.
    expect(work).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ job: 'maintenance', outcome: 'skipped', instanceId: 'api-2' });
  });

  it('releases the lease after a failed run and reports the failure', async () => {
    const { lease, release } = aLease();
    const run = vi.fn(() => Promise.reject(new Error('provider down')));
    const onError = vi.fn();
    const reports: JobRunReport[] = [];
    const task = startRecurring({
      everyMs: 15_000,
      name: 'reconcile-payments',
      lease,
      owner: 'api-1',
      ttlMs: 60_000,
      run,
      onError,
      onRun: (report) => reports.push(report),
      now: () => t0,
      timers: noTimers,
    });

    await expect(task.trigger()).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'provider down' }));
    expect(release).toHaveBeenCalledTimes(1);
    expect(reports[0]).toMatchObject({ outcome: 'failed', detail: 'provider down' });
  });

  it('reports an acquire error through onError and still resolves the tick', async () => {
    const lease: JobLease = {
      acquire: vi.fn(async () => {
        throw new Error('database is closed');
      }),
      release: vi.fn(async () => undefined),
    };
    const work = vi.fn(() => Promise.resolve());
    const onError = vi.fn();
    const reports: JobRunReport[] = [];
    const task = startRecurring({
      everyMs: 15_000,
      name: 'maintenance',
      lease,
      owner: 'api-1',
      ttlMs: 30 * 60_000,
      run: work,
      onError,
      onRun: (report) => reports.push(report),
      now: () => t0,
      timers: noTimers,
    });

    // Acquire errors are reported, never swallowed and never a reason to crash the process.
    await expect(task.trigger()).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'database is closed' }));
    expect(work).not.toHaveBeenCalled();
    expect(reports[0]).toMatchObject({
      outcome: 'failed',
      detail: 'lease acquire failed: database is closed',
    });
    // The next tick still tries again: one failure never disables the schedule.
    await expect(task.trigger()).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('never throws when the release fails: shutdown may close the database first', async () => {
    const lease: JobLease = {
      acquire: vi.fn(async () => true),
      release: vi.fn(async () => {
        throw new Error('database is not open');
      }),
    };
    const reports: JobRunReport[] = [];
    const task = startRecurring({
      everyMs: 15_000,
      name: 'reconcile-payments',
      lease,
      owner: 'api-1',
      ttlMs: 60_000,
      run: () => Promise.resolve(),
      onError: vi.fn(),
      onRun: (report) => reports.push(report),
      now: () => t0,
      timers: noTimers,
    });

    await expect(task.trigger()).resolves.toBeUndefined();
    expect(reports[0]).toMatchObject({
      outcome: 'failed',
      detail: 'lease release failed: database is not open',
    });
  });

  it('keeps the local in-flight guard: a second tick does not acquire or run again', async () => {
    const { lease, acquire } = aLease();
    const { run, resolve } = deferredRun();
    const work = vi.fn(run);
    const task = startRecurring({
      everyMs: 15_000,
      name: 'reconcile-payments',
      lease,
      owner: 'api-1',
      ttlMs: 60_000,
      run: work,
      onError: vi.fn(),
      now: () => t0,
      timers: noTimers,
    });

    const first = task.trigger();
    const second = task.trigger();
    await Promise.resolve(); // let the lease acquire settle and the run start
    expect(work).toHaveBeenCalledTimes(1);
    expect(acquire).toHaveBeenCalledTimes(1);

    resolve();
    await Promise.all([first, second]);
    expect(task.running).toBe(false);
  });

  it('a reporter that throws never breaks the schedule', async () => {
    const { lease } = aLease();
    const work = vi.fn(() => Promise.resolve());
    const task = startRecurring({
      everyMs: 15_000,
      name: 'maintenance',
      lease,
      owner: 'api-1',
      ttlMs: 30 * 60_000,
      run: work,
      onError: vi.fn(),
      onRun: () => {
        throw new Error('registry broken');
      },
      now: () => t0,
      timers: noTimers,
    });

    await expect(task.trigger()).resolves.toBeUndefined();
    await task.trigger();
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('refuses a leased task with half of its lease configuration', () => {
    const { lease } = aLease();
    expect(() =>
      startRecurring({ everyMs: 15_000, run: () => Promise.resolve(), onError: vi.fn(), lease }),
    ).toThrow(/needs a stable name/);
    expect(() =>
      startRecurring({
        everyMs: 15_000,
        name: 'maintenance',
        lease,
        owner: 'api-1',
        ttlMs: 0,
        run: () => Promise.resolve(),
        onError: vi.fn(),
      }),
    ).toThrow(/positive ttlMs/);
  });
});
