import { AsyncLocalStorage } from 'node:async_hooks';
import type { Logger } from '../../application/ports/logger.js';

type Level = 'info' | 'warn' | 'error';
type Context = Record<string, unknown>;

/** One JSON object per line on stdout/stderr, ready for any log collector. */
export class JsonLogger implements Logger {
  /**
   * Context of the work in progress (request id). `AsyncLocalStorage` keeps it on every line the
   * request writes, including the ones written from async adapters deep in the call stack (#171),
   * without threading a logger through every port.
   */
  private readonly ambient = new AsyncLocalStorage<Context>();

  constructor(private readonly base: Context = { service: 'al-tiro-api' }) {}

  info(message: string, context: Context = {}): void {
    this.write('info', message, context);
  }
  warn(message: string, context: Context = {}): void {
    this.write('warn', message, context);
  }
  error(message: string, context: Context = {}): void {
    this.write('error', message, context);
  }

  withContext<T>(context: Context, fn: () => T): T {
    const parent = this.ambient.getStore() ?? {};
    return this.ambient.run({ ...parent, ...context }, fn);
  }

  private write(level: Level, message: string, context: Context): void {
    const line = JSON.stringify({
      time: new Date().toISOString(),
      level,
      message,
      ...this.base,
      ...this.ambient.getStore(),
      ...context,
    });
    (level === 'info' ? process.stdout : process.stderr).write(`${line}\n`);
  }
}

/** Keeps log entries in memory (tests) or discards them. */
export class MemoryLogger implements Logger {
  readonly entries: { level: Level; message: string; context: Record<string, unknown> }[] = [];
  private readonly ambient = new AsyncLocalStorage<Context>();

  info(message: string, context: Context = {}): void {
    this.entries.push({ level: 'info', message, context: { ...this.ambient.getStore(), ...context } });
  }
  warn(message: string, context: Context = {}): void {
    this.entries.push({ level: 'warn', message, context: { ...this.ambient.getStore(), ...context } });
  }
  error(message: string, context: Context = {}): void {
    this.entries.push({ level: 'error', message, context: { ...this.ambient.getStore(), ...context } });
  }

  withContext<T>(context: Context, fn: () => T): T {
    const parent = this.ambient.getStore() ?? {};
    return this.ambient.run({ ...parent, ...context }, fn);
  }
}
