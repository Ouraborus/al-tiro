import type { Logger } from '../application/ports/logger.js';

/**
 * Graceful shutdown of the API process (#178).
 *
 * `server.close()` stops accepting connections but waits for open ones; the shopper's SSE stream
 * stays open for the whole visit, so the callback that closes the database may never run before
 * Render kills the process. The handler therefore drains the SSE registry first, then closes the
 * server, and forces the remaining connections closed after a deadline. The database is closed
 * once, and a second signal exits non-zero instead of waiting again.
 */

/** The part of `node:http`'s `Server` shutdown needs. A fake in tests. */
export interface ClosableServer {
  close(callback: (error?: Error) => void): void;
  /** Node 18.2+: closes every connection, including keep-alive and streaming ones. */
  closeAllConnections?(): void;
}

/** How long `server.close` may wait before the remaining connections are forced closed. */
export const DEFAULT_SHUTDOWN_DEADLINE_MS = 5_000;

export interface ShutdownDependencies {
  readonly server: ClosableServer;
  /** Stops every recurring job so no new sweep starts during the drain. */
  readonly stopTimers: () => void;
  /** Ends every open SSE stream (the `SseClients` registry). */
  readonly drainSse: () => void;
  /** Closes the SQLite database. Called at most once, on the first signal. */
  readonly closeDatabase: () => void;
  readonly logger: Logger;
  readonly exit: (code: number) => void;
  readonly deadlineMs?: number;
}

export type ShutdownHandler = (signal: string) => Promise<void>;

export function createShutdownHandler(deps: ShutdownDependencies): ShutdownHandler {
  const deadlineMs = deps.deadlineMs ?? DEFAULT_SHUTDOWN_DEADLINE_MS;
  let started = false;
  let forced = false;
  let databaseClosed = false;

  const closeDatabaseOnce = (): void => {
    if (databaseClosed) return;
    databaseClosed = true;
    deps.closeDatabase();
  };

  return async (signal) => {
    if (started) {
      // A second signal means the platform is impatient: close everything now and let the
      // restart happen. `process.exit` does not return, so nothing below runs twice.
      forced = true;
      deps.logger.warn('second shutdown signal: forcing exit', { signal });
      deps.server.closeAllConnections?.();
      closeDatabaseOnce();
      deps.exit(1);
      return;
    }

    started = true;
    deps.logger.info('shutdown started', { signal });
    deps.stopTimers();
    deps.drainSse();

    let timer: NodeJS.Timeout | undefined;
    const closed = new Promise<void>((resolve) => {
      deps.server.close(() => resolve());
    });
    const deadline = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), deadlineMs);
      timer.unref();
    });
    const timedOut = await Promise.race([closed.then(() => false), deadline]);
    clearTimeout(timer);

    // The second signal already closed everything and exited; on a real process this code is
    // never reached (exit terminates), so this only keeps the promise honest in tests.
    if (forced) return;

    if (timedOut) {
      deps.logger.warn('shutdown deadline reached: closing remaining connections', { deadlineMs });
      deps.server.closeAllConnections?.();
    }
    closeDatabaseOnce();
    // One line per shutdown: `forced` says whether a stream had to be cut at the deadline.
    deps.logger.info('shutdown complete', { signal, forced: timedOut });
    deps.exit(0);
  };
}

/** The part of `process` the fatal handlers need; an `EventEmitter` in tests. */
export interface FatalEventSource {
  on(event: 'unhandledRejection' | 'uncaughtException', listener: (reason: unknown) => void): unknown;
}

export interface FatalHandlerDependencies {
  readonly process: FatalEventSource;
  readonly logger: Logger;
  readonly exit: (code: number) => void;
}

/**
 * Never swallow a background failure (#178). A rejection nobody awaited and a synchronous crash
 * are logged with the error path and exit non-zero, so the platform restarts the process and the
 * failure is visible in the logs instead of leaving a half-working instance.
 */
export function installFatalHandlers(deps: FatalHandlerDependencies): void {
  deps.process.on('unhandledRejection', (reason: unknown) => {
    deps.logger.error('unhandled rejection', { error: describeError(reason) });
    deps.exit(1);
  });
  deps.process.on('uncaughtException', (error: unknown) => {
    deps.logger.error('uncaught exception', { error: describeError(error) });
    deps.exit(1);
  });
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`;
  return String(error);
}
