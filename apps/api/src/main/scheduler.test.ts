import { describe, expect, it, vi } from 'vitest';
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
