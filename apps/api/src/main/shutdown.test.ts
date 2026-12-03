import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SseClients } from '../adapters/http/sse-clients.js';
import { MemoryLogger } from '../adapters/logging/json-logger.js';
import { createShutdownHandler, installFatalHandlers, type ClosableServer } from './shutdown.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('createShutdownHandler', () => {
  it('stops the timers, ends open streams, closes the server and the database once, exits 0', async () => {
    const logger = new MemoryLogger();
    const clients = new SseClients();
    const order: string[] = [];
    clients.add(() => order.push('sse-ended'));
    const stopTimers = vi.fn(() => order.push('timers-stopped'));
    const closeDatabase = vi.fn(() => order.push('db-closed'));
    const exit = vi.fn();
    const closeAllConnections = vi.fn();
    const server: ClosableServer = {
      close: (callback) => {
        order.push('server-closing');
        callback();
      },
      closeAllConnections,
    };
    const shutdown = createShutdownHandler({
      server,
      stopTimers,
      drainSse: () => clients.closeAll(),
      closeDatabase,
      logger,
      exit,
      deadlineMs: 5_000,
    });

    await shutdown('SIGTERM');

    expect(order).toEqual(['timers-stopped', 'sse-ended', 'server-closing', 'db-closed']);
    expect(closeAllConnections).not.toHaveBeenCalled();
    expect(closeDatabase).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
    expect(logger.entries.map((entry) => entry.message)).toEqual(['shutdown started', 'shutdown complete']);
  });

  it('forces the remaining connections closed after the deadline, then closes the database once', async () => {
    vi.useFakeTimers();
    const logger = new MemoryLogger();
    const closeDatabase = vi.fn();
    const exit = vi.fn();
    const closeAllConnections = vi.fn();
    // An SSE stream keeps `server.close` from finishing: the callback is never called.
    const server: ClosableServer = { close: () => undefined, closeAllConnections };
    const shutdown = createShutdownHandler({
      server,
      stopTimers: vi.fn(),
      drainSse: vi.fn(),
      closeDatabase,
      logger,
      exit,
      deadlineMs: 5_000,
    });

    const done = shutdown('SIGTERM');
    await vi.advanceTimersByTimeAsync(5_000);
    await done;

    expect(closeAllConnections).toHaveBeenCalledOnce();
    expect(closeDatabase).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
    expect(logger.entries.map((entry) => entry.message)).toContain(
      'shutdown deadline reached: closing remaining connections',
    );
  });

  it('a second signal forces a non-zero exit and never closes the database twice', async () => {
    vi.useFakeTimers();
    const logger = new MemoryLogger();
    const closeDatabase = vi.fn();
    const exit = vi.fn();
    const closeAllConnections = vi.fn();
    const server: ClosableServer = { close: () => undefined, closeAllConnections };
    const shutdown = createShutdownHandler({
      server,
      stopTimers: vi.fn(),
      drainSse: vi.fn(),
      closeDatabase,
      logger,
      exit,
      deadlineMs: 5_000,
    });

    const first = shutdown('SIGTERM');
    await shutdown('SIGINT');

    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(closeAllConnections).toHaveBeenCalledOnce();
    expect(closeDatabase).toHaveBeenCalledOnce();

    // The in-flight first signal finishes without logging a second completion or exiting 0.
    await vi.advanceTimersByTimeAsync(5_000);
    await first;
    expect(exit).toHaveBeenCalledTimes(1);
    expect(closeDatabase).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalledWith(0);
  });
});

describe('installFatalHandlers', () => {
  it('logs an unhandled rejection with its stack and exits non-zero', () => {
    const emitter = new EventEmitter();
    const logger = new MemoryLogger();
    const exit = vi.fn();
    installFatalHandlers({ process: emitter, logger, exit });

    emitter.emit('unhandledRejection', new Error('background reservation failed'));

    expect(logger.entries[0]).toMatchObject({
      level: 'error',
      message: 'unhandled rejection',
      context: { error: expect.stringContaining('background reservation failed') },
    });
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('logs an uncaught exception and a non-Error reason without swallowing them', () => {
    const emitter = new EventEmitter();
    const logger = new MemoryLogger();
    const exit = vi.fn();
    installFatalHandlers({ process: emitter, logger, exit });

    emitter.emit('uncaughtException', new Error('boom'));
    emitter.emit('unhandledRejection', 'a rejection reason');

    expect(logger.entries).toHaveLength(2);
    expect(logger.entries[0]).toMatchObject({ level: 'error', message: 'uncaught exception' });
    expect(logger.entries[1]).toMatchObject({
      level: 'error',
      message: 'unhandled rejection',
      context: { error: 'a rejection reason' },
    });
    expect(exit).toHaveBeenCalledTimes(2);
    expect(exit).toHaveBeenNthCalledWith(1, 1);
    expect(exit).toHaveBeenNthCalledWith(2, 1);
  });
});
