/**
 * Tracks the open Server-Sent Events responses of the API (#178). A stream stays open for the
 * whole shopping visit, and `server.close()` waits for every open connection, so on SIGTERM the
 * callback that closes the database would never run before the platform kills the process.
 *
 * The registry belongs to the HTTP adapter because it owns express responses; the SSE routes
 * register their `close()` and call the returned function when the stream ends for any other
 * reason (payment settled, client disconnected).
 */
export class SseClients {
  private readonly ends = new Set<() => void>();

  /** Registers an open stream; call the returned function when it closes for another reason. */
  add(end: () => void): () => void {
    this.ends.add(end);
    return () => {
      this.ends.delete(end);
    };
  }

  /** How many streams are open (diagnostics and tests). */
  get size(): number {
    return this.ends.size;
  }

  /**
   * Ends every open stream. Each `end` unregisters itself, so the set is copied first; a second
   * call is a no-op, which keeps shutdown idempotent.
   */
  closeAll(): void {
    for (const end of [...this.ends]) {
      this.ends.delete(end);
      end();
    }
  }
}
