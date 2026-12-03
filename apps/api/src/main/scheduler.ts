/**
 * The one way a periodic job runs in the API process (`server.ts`). A tick never starts on top of
 * itself: a slow provider, a cold SQLite write or a PAC outage stretches a run, and overlapping
 * runs would multiply the same calls and the load that is already hurting (#176, #178).
 *
 * The interval is unref'd so it never keeps the process alive on its own; the HTTP server does.
 * The guard is one flag per task: `stop()` only disables the schedule, a run already in flight is
 * allowed to finish (shutdown owns the deadline, see `shutdown.ts`).
 */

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

export interface RecurringTaskOptions {
  /** Interval between ticks, in milliseconds. */
  readonly everyMs: number;
  /** The work of one tick. Never called concurrently with itself. */
  readonly run: () => Promise<unknown>;
  /** Reports a failed run; the schedule keeps ticking. Errors are never swallowed silently. */
  readonly onError: (error: unknown) => void;
  /** Test seam: fake timers drive ticks without waiting. */
  readonly timers?: RecurringTimers;
}

export interface RecurringTask {
  /** Runs one tick now unless the previous one is still in flight. Resolves when it finishes. */
  trigger(): Promise<void>;
  /** Stops the interval. Does not cancel a run already in flight. */
  stop(): void;
  /** True while a run is in flight. */
  readonly running: boolean;
}

export function startRecurring(options: RecurringTaskOptions): RecurringTask {
  const timers = options.timers ?? defaultTimers;
  let running = false;
  let inFlight: Promise<void> | null = null;

  const trigger = (): Promise<void> => {
    if (running) return inFlight ?? Promise.resolve();
    running = true;
    inFlight = options
      .run()
      .then(
        () => undefined,
        (error: unknown) => options.onError(error),
      )
      .finally(() => {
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
