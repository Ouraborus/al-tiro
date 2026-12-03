import { afterEach, describe, expect, it, vi } from 'vitest';
import { JsonLogger, MemoryLogger } from './json-logger.js';

describe('JsonLogger', () => {
  afterEach(() => vi.restoreAllMocks());

  it('writes one JSON line per entry: info to stdout, warnings and errors to stderr', () => {
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const logger = new JsonLogger({ service: 'test' });

    logger.info('hello', { a: 1 });
    logger.warn('careful');
    logger.error('boom');

    const line = JSON.parse(String(out.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(line).toMatchObject({ level: 'info', message: 'hello', service: 'test', a: 1 });
    expect(err.mock.calls.map((c) => (JSON.parse(String(c[0])) as { level: string }).level)).toEqual([
      'warn',
      'error',
    ]);
  });

  it('adds the context to every line written while the work runs, including async work', async () => {
    const logger = new MemoryLogger();
    await logger.withContext({ requestId: 'req-1' }, async () => {
      await Promise.resolve();
      logger.info('inside');
      logger.info('with own field', { extra: 1 });
    });
    logger.info('outside');

    expect(logger.entries[0]?.context).toEqual({ requestId: 'req-1' });
    expect(logger.entries[1]?.context).toEqual({ requestId: 'req-1', extra: 1 });
    // The context does not leak outside the work it wraps.
    expect(logger.entries[2]?.context).toEqual({});
  });

  it('nests contexts and restores the outer one when the inner work ends', () => {
    const logger = new MemoryLogger();
    logger.withContext({ requestId: 'outer' }, () => {
      logger.info('outer line');
      logger.withContext({ step: 'webhook' }, () => logger.info('inner line'));
      logger.info('outer again');
    });
    expect(logger.entries.map((entry) => entry.context)).toEqual([
      { requestId: 'outer' },
      { requestId: 'outer', step: 'webhook' },
      { requestId: 'outer' },
    ]);
  });

  it('MemoryLogger keeps entries', () => {
    const logger = new MemoryLogger();
    logger.info('a');
    logger.warn('b', { x: 1 });
    logger.error('c');
    expect(logger.entries.map((e) => e.level)).toEqual(['info', 'warn', 'error']);
  });
});
