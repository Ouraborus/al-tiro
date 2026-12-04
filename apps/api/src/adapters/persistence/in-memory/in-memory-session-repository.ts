import type { SessionId, ShoppingSession } from '@al-tiro/domain';
import type { SessionRepository } from '../../../application/ports/repositories/session-repository.js';
import type { SaveOutcome } from '../../../application/ports/repositories/save-result.js';

export class InMemorySessionRepository implements SessionRepository {
  private readonly sessions = new Map<SessionId, ShoppingSession>();

  async findById(id: SessionId): Promise<ShoppingSession | null> {
    return this.sessions.get(id) ?? null;
  }

  /** Same version guard as SQLite's conditional upsert (#175). */
  async save(session: ShoppingSession, expectedVersion?: number): Promise<SaveOutcome> {
    const stored = this.sessions.get(session.id);
    if (stored && expectedVersion !== undefined && stored.version !== expectedVersion) return 'stale';
    this.sessions.set(session.id, session);
    return 'saved';
  }
}
