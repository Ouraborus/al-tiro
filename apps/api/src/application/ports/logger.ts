/** Port: structured logging. Never log credentials, tokens or shoppers' personal data. */
export interface Logger {
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
  /**
   * Runs `fn` with `context` added to every line this logger writes while it runs, including
   * asynchronous work it starts (the request id of a request, #171). Implementations must be
   * re-entrant and must not leak the context after `fn` resolves or throws.
   *
   * Optional so a minimal test logger stays a two-line object; callers fall back to plain `fn()`.
   */
  withContext?<T>(context: Record<string, unknown>, fn: () => T): T;
}
