import type { StaffToken, StaffTokenId, StoreId } from '@al-tiro/domain';
import type { StaffTokenRepository } from '../../../application/ports/repositories/index.js';

export class InMemoryStaffTokenRepository implements StaffTokenRepository {
  private readonly tokens = new Map<StaffTokenId, StaffToken>();

  async findById(id: StaffTokenId): Promise<StaffToken | null> {
    return this.tokens.get(id) ?? null;
  }

  async findByTokenHash(tokenHash: string): Promise<StaffToken | null> {
    for (const token of this.tokens.values()) {
      if (token.tokenHash === tokenHash) return token;
    }
    return null;
  }

  async listByStore(storeId: StoreId): Promise<readonly StaffToken[]> {
    return [...this.tokens.values()]
      .filter((token) => token.storeId === storeId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async save(token: StaffToken): Promise<void> {
    this.tokens.set(token.id, token);
  }
}
