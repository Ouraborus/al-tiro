/**
 * The one way a periodic job runs in the API process (`server.ts`). A tick never starts on top of
 * itself: a slow provider, a cold SQLite write or a PAC outage stretches a run, and overlapping
 * runs would multiply the same calls and the load that is already hurting (#176, #178).
 *
 * With more than one instance a tick must also not start on another process (#221, ADR-0017
 * phase 3): when the task has a `JobLease`, the tick acquires it atomically first. The winner
 * runs and releases it in `finally`; the loser reports a skip and calls nothing. The local guard
 * below stays as defence in depth, and the lease stays a coordination hint, not a correctness
 * guarantee: work under it must be idempotent, because a paused instance can outlive its TTL.
 *
 * A release failure is recorded in the run report and never thrown: shutdown may close the
 * database while a run is finishing (`shutdown.ts`), and the lease expires on its own either way.
 *
 * The interval is unref'd so it never keeps the process alive on its own; the HTTP server does.
 * The guard is one flag per task: `stop()` only disables the schedule, a run already in flight is
 * allowed to finish (shutdown owns the deadline, see `shutdown.ts`).
 */

import type { JobLease } from '../application/ports/job-lease.js';
import type { JobRunOutcome, JobRunReport } from '../application/ports/job-run-registry.js';

export interface RecurringTimers {
  setInterval(tick: () => void, everyMs: number): unknown;
  clearInterval(handle: unknown): void;
}

const defaultTimers: RecurringTimers = {
  setInterval: (tick, everyMs) => {
    const handle = setInterval(tick, everyMs);
    handle.unref();
    return handle;
  },
  clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
};

/** The distributed-lease half of a task's configuration: all four fields, or none. */
interface LeasedJob {
  readonly adapter: JobLease;
  readonly name: string;
  readonly owner: string;
  readonly ttlMs: number;
}

export interface RecurringTaskOptions {
  /** Interval between ticks, in milliseconds. */
  readonly everyMs: number;
  /** The work of one tick. Never called concurrently with itself, and never while another owner's lease is live. */
  readonly run: () => Promise<unknown>;
  /** Reports a failed run; the schedule keeps ticking. Errors are never swallowed silently. */
  readonly onError: (error: unknown) => void;
  /** Test seam: fake timers drive ticks without waiting. */
  readonly timers?: RecurringTimers;
  /** Test seam: the clock used for lease instants and run timing. Defaults to the system clock. */
  readonly now?: () => Date;
  /**
   * Stable job name, e.g. `reconcile-payments`: the lease name and the `/health.jobs` key.
   * Required when `lease` is set.
   */
  readonly name?: string;
  /** The distributed lease. When set, at most one instance runs each tick (ADR-0017 phase 3, #221). */
  readonly lease?: JobLease;
  /** This process's instance id, the lease owner. Required when `lease` is set. */
  readonly owner?: string;
  /**
   * How long a run may hold the lease. Must exceed the job's longest expected run, so a healthy
   * instance never loses it mid-run; a crashed instance is taken over when it expires.
   */
  readonly ttlMs?: number;
  /** Observability: called once per finished tick, with `ran`, `failed` or `skipped` (#221). */
  readonly onRun?: (report: JobRunReport) => void;
}

export interface RecurringTask {
  /** Runs one tick now unless the previous one is still in flight. Resolves when it finishes. */
  trigger(): Promise<void>;
  /** Stops the interval. Does not cancel a run already in flight. */
  stop(): void;
  /** True while a run is in flight. */
  readonly running: boolean;
}

/** Longest error text `/health` carries; short on purpose, and never a stack trace. */
const MAX_DETAIL_LENGTH = 200;

export function startRecurring(options: RecurringTaskOptions): RecurringTask {
  const timers = options.timers ?? defaultTimers;
  const now = options.now ?? (() => new Date());
  const leased = leasedJob(options);
  const jobName = leased?.name ?? options.name ?? 'unnamed';
  const instanceId = leased?.owner ?? options.owner ?? 'unknown';
  let running = false;
  let inFlight: Promise<void> | null = null;

  /** Publishes one report; observability must never break the schedule or crash the process. */
  const report = (outcome: JobRunOutcome, startedAt: Date, detail: string | null): void => {
    if (options.onRun === undefined) return;
    const finishedAt = now();
    try {
      options.onRun({
        job: jobName,
        outcome,
        instanceId,
        startedAt,
        finishedAt,
        durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
        detail,
      });
    } catch {
      // A failing reporter is a bug in the reporter, not a reason to lose the schedule.
    }
  };

  /** Runs the job and returns its short failure message, or `null` on success. */
  const execute = async (): Promise<string | null> => {
    try {
      await options.run();
      return null;
    } catch (error) {
      options.onError(error);
      return describeFailure(error);
    }
  };

  const attempt = async (): Promise<void> => {
    const startedAt = now();
    if (leased === null) {
      const failure = await execute();
      report(failure === null ? 'ran' : 'failed', startedAt, failure);
      return;
    }

    let acquired: boolean;
    try {
      acquired = await leased.adapter.acquire(leased.name, leased.owner, now(), leased.ttlMs);
    } catch (error) {
      // An acquire error is a failed tick, not a skip: nothing ran and the operator must see it.
      options.onError(error);
      report('failed', startedAt, `lease acquire failed: ${describeFailure(error)}`);
      return;
    }
    if (!acquired) {
      // Another live instance owns the job: report the skip and never call the work.
      report('skipped', startedAt, null);
      return;
    }

    let failure: string | null = null;
    try {
      failure = await execute();
    } finally {
      try {
        await leased.adapter.release(leased.name, leased.owner);
      } catch (error) {
        // Shutdown may close the database under a finishing run; the lease expires on its own.
        failure = joinDetail(failure, `lease release failed: ${describeFailure(error)}`);
      }
    }
    report(failure === null ? 'ran' : 'failed', startedAt, failure);
  };

  const trigger = (): Promise<void> => {
    if (running) return inFlight ?? Promise.resolve();
    running = true;
    inFlight = attempt().finally(() => {
      running = false;
      inFlight = null;
    });
    return inFlight;
  };

  const handle = timers.setInterval(() => void trigger(), options.everyMs);

  return {
    trigger,
    stop: () => timers.clearInterval(handle),
    get running() {
      return running;
    },
  };
}

/** Validates the all-or-nothing lease configuration, so a half-wired job fails at boot. */
function leasedJob(options: RecurringTaskOptions): LeasedJob | null {
  if (options.lease === undefined) return null;
  const { name, owner, ttlMs } = options;
  if (name === undefined || owner === undefined || ttlMs === undefined || ttlMs <= 0) {
    throw new Error(
      'startRecurring: a leased job needs a stable name, an owner instance id and a positive ttlMs',
    );
  }
  return { adapter: options.lease, name, owner, ttlMs };
}

/** One short single-line message for the report: no newlines, no stack trace. */
function describeFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const singleLine = message.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= MAX_DETAIL_LENGTH) return singleLine;
  return `${singleLine.slice(0, MAX_DETAIL_LENGTH - 1)}…`;
}

/** Combines two failure reasons for one report, keeping the whole detail within the limit. */
function joinDetail(first: string | null, second: string): string {
  return describeFailure(first === null ? second : `${first}; ${second}`);
}
