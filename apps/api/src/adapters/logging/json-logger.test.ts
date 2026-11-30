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

  it('MemoryLogger keeps entries', () => {
    const logger = new MemoryLogger();
    logger.info('a');
    logger.warn('b', { x: 1 });
    logger.error('c');
    expect(logger.entries.map((e) => e.level)).toEqual(['info', 'warn', 'error']);
  });
});
