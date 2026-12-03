import type { MerchantSession } from '@al-tiro/domain';
import type { MerchantSessionRepository } from '../../../application/ports/repositories/merchant-session-repository.js';

export class InMemoryMerchantSessionRepository implements MerchantSessionRepository {
  private readonly sessions = new Map<string, MerchantSession>();

  async findByTokenHash(tokenHash: string): Promise<MerchantSession | null> {
    return this.sessions.get(tokenHash) ?? null;
  }

  async save(session: MerchantSession): Promise<void> {
    this.sessions.set(session.tokenHash, session);
  }

  async deleteByTokenHash(tokenHash: string): Promise<void> {
    // `Map.delete` answers whether something was there; sign-out deliberately ignores that.
    this.sessions.delete(tokenHash);
  }

  async deleteExpired(now: Date): Promise<number> {
    let deleted = 0;
    for (const [tokenHash, session] of this.sessions) {
      if (!session.isExpired(now)) continue;
      this.sessions.delete(tokenHash);
      deleted += 1;
    }
    return deleted;
  }
}
