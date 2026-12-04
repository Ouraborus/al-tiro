import type { SessionId, ShoppingSession, StoreId } from '@al-tiro/domain';
import type { SessionRepository } from '../../../application/ports/repositories/session-repository.js';
import type { SaveOutcome } from '../../../application/ports/repositories/save-result.js';
import { InMemoryPurchaseData } from './in-memory-purchase-data.js';

export class InMemorySessionRepository implements SessionRepository {
  constructor(private readonly data = new InMemoryPurchaseData()) {}

  async findById(id: SessionId): Promise<ShoppingSession | null> {
    return this.data.sessions.get(id) ?? null;
  }

  /** Same version guard as SQLite's conditional upsert (#175). */
  async save(session: ShoppingSession, expectedVersion?: number): Promise<SaveOutcome> {
    const stored = this.data.sessions.get(session.id);
    if (stored && expectedVersion !== undefined && stored.version !== expectedVersion) return 'stale';
    this.data.sessions.set(session.id, session);
    return 'saved';
  }

  /** Same bounded, store-scoped, oldest-first delete as the SQLite adapter (#105). */
  async deleteExpiredBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number> {
    const expired = [...this.data.sessions.values()]
      .filter((session) => session.storeId === storeId && session.expiresAt.getTime() < cutoff.getTime())
      .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, limit);
    for (const session of expired) this.data.sessions.delete(session.id);
    return expired.length;
  }
}
