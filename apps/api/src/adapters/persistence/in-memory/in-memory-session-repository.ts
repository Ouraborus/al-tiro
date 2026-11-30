import type { SessionId, ShoppingSession } from '@al-tiro/domain';
import type { SessionRepository } from '../../../application/ports/repositories/session-repository.js';

export class InMemorySessionRepository implements SessionRepository {
  private readonly sessions = new Map<SessionId, ShoppingSession>();

  async findById(id: SessionId): Promise<ShoppingSession | null> {
    return this.sessions.get(id) ?? null;
  }

  async save(session: ShoppingSession): Promise<void> {
    this.sessions.set(session.id, session);
  }
}
