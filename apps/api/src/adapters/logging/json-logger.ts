import type { Logger } from '../../application/ports/logger.js';

type Level = 'info' | 'warn' | 'error';

/** One JSON object per line on stdout/stderr, ready for any log collector. */
export class JsonLogger implements Logger {
  constructor(private readonly base: Record<string, unknown> = { service: 'al-tiro-api' }) {}

  info(message: string, context: Record<string, unknown> = {}): void {
    this.write('info', message, context);
  }
  warn(message: string, context: Record<string, unknown> = {}): void {
    this.write('warn', message, context);
  }
  error(message: string, context: Record<string, unknown> = {}): void {
    this.write('error', message, context);
  }

  private write(level: Level, message: string, context: Record<string, unknown>): void {
    const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...this.base, ...context });
    (level === 'info' ? process.stdout : process.stderr).write(`${line}\n`);
  }
}

/** Keeps log entries in memory (tests) or discards them. */
export class MemoryLogger implements Logger {
  readonly entries: { level: Level; message: string; context: Record<string, unknown> }[] = [];

  info(message: string, context: Record<string, unknown> = {}): void {
    this.entries.push({ level: 'info', message, context });
  }
  warn(message: string, context: Record<string, unknown> = {}): void {
    this.entries.push({ level: 'warn', message, context });
  }
  error(message: string, context: Record<string, unknown> = {}): void {
    this.entries.push({ level: 'error', message, context });
  }
}
