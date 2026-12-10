import type { Merchant, MerchantId } from '@al-tiro/domain';
import {
  EmailInUseError,
  type MerchantRepository,
} from '../../../application/ports/repositories/merchant-repository.js';

export class InMemoryMerchantRepository implements MerchantRepository {
  private readonly merchants = new Map<MerchantId, Merchant>();
  private readonly byEmail = new Map<string, MerchantId>();

  async findById(id: MerchantId): Promise<Merchant | null> {
    return this.merchants.get(id) ?? null;
  }

  async findByEmail(email: string): Promise<Merchant | null> {
    const id = this.byEmail.get(email);
    return id === undefined ? null : (this.merchants.get(id) ?? null);
  }

  async list(): Promise<readonly Merchant[]> {
    // The id tiebreak is a code-unit comparison, not `localeCompare`: SQLite orders the id with
    // its BINARY collation, and both adapters must answer the same order for the same rows.
    const byId = (a: Merchant, b: Merchant): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return [...this.merchants.values()].sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || byId(a, b),
    );
  }

  async listByEmployer(employerId: MerchantId): Promise<readonly Merchant[]> {
    // Same order as `list`: createdAt, then the id as a code-unit tiebreak (SQLite's BINARY
    // collation), so both adapters answer the same rows in the same order.
    const byId = (a: Merchant, b: Merchant): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return [...this.merchants.values()]
      .filter((merchant) => merchant.employerId === employerId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || byId(a, b));
  }

  async save(merchant: Merchant): Promise<void> {
    const owner = this.byEmail.get(merchant.email);
    if (owner !== undefined && owner !== merchant.id) throw new EmailInUseError(merchant.email);

    const existing = this.merchants.get(merchant.id);
    if (existing && existing.email !== merchant.email) this.byEmail.delete(existing.email);
    this.merchants.set(merchant.id, merchant);
    this.byEmail.set(merchant.email, merchant.id);
  }
}
