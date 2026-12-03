/**
 * Helpers for tests that must run two writers at the same time (#186).
 *
 * A single-threaded suite cannot see the races that reach production. A concurrency test starts
 * both flows together (`together`) and forces the dangerous interleaving with a `gate` or a
 * `rendezvous`, instead of hoping the event loop schedules them that way.
 */

/** A one-shot gate: a flow parks on `opened` until the test calls `open()`. */
export interface Gate {
  readonly opened: Promise<void>;
  open(): void;
}

/** Creates a gate that releases every parked flow when `open()` is called. */
export function gate(): Gate {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open: () => open() };
}

/**
 * A rendezvous for `parties` callers: each call resolves once all of them have arrived. Use it
 * to force both writers to read their snapshot before either one writes.
 */
export function rendezvous(parties: number): () => Promise<void> {
  let arrived = 0;
  let release!: () => void;
  const allArrived = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async () => {
    arrived += 1;
    if (arrived >= parties) release();
    await allArrived;
  };
}

/** Runs the thunks at once and resolves with their results, in argument order (typed Promise.all). */
export async function together<T extends readonly unknown[]>(
  ...runs: { [K in keyof T]: () => Promise<T[K]> }
): Promise<T> {
  return (await Promise.all(runs.map((run) => run()))) as unknown as T;
}

/** A settled outcome, so one rejection in a concurrent write does not abort the other flows. */
export type Settled<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: unknown };

/** Resolves with the promise's value or its rejection reason instead of throwing. */
export async function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await promise };
  } catch (reason) {
    return { ok: false, reason };
  }
}

/** Narrows a possibly absent value, so tests never need a non-null assertion. */
export function present<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`expected ${what} to be present`);
  return value;
}
