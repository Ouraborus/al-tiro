import type { StoreId } from '@al-tiro/domain';
import type { JobLease } from '../../../application/ports/job-lease.js';
import type {
  GlobalInvoiceRecord,
  GlobalInvoiceRepository,
} from '../../../application/ports/repositories/global-invoice-repository.js';

const keyOf = (storeId: StoreId, periodKey: string) => `${storeId}|${periodKey}`;

export class InMemoryGlobalInvoiceRepository implements GlobalInvoiceRepository {
  private readonly records = new Map<string, GlobalInvoiceRecord>();

  async find(storeId: StoreId, periodKey: string): Promise<GlobalInvoiceRecord | null> {
    return this.records.get(keyOf(storeId, periodKey)) ?? null;
  }

  async listByStore(storeId: StoreId): Promise<readonly GlobalInvoiceRecord[]> {
    return [...this.records.values()]
      .filter((record) => record.storeId === storeId)
      .sort(
        (a, b) => b.periodStart.getTime() - a.periodStart.getTime() || a.periodKey.localeCompare(b.periodKey),
      );
  }

  async hasAnyForStore(storeId: StoreId): Promise<boolean> {
    return [...this.records.values()].some((record) => record.storeId === storeId);
  }

  async listUnfinished(): Promise<readonly GlobalInvoiceRecord[]> {
    return [...this.records.values()]
      .filter((record) => record.status === 'pending' || record.status === 'blocked')
      .sort(
        (a, b) =>
          a.periodStart.getTime() - b.periodStart.getTime() ||
          a.storeId.localeCompare(b.storeId) ||
          a.periodKey.localeCompare(b.periodKey),
      );
  }

  async save(record: GlobalInvoiceRecord): Promise<void> {
    this.records.set(keyOf(record.storeId, record.periodKey), record);
  }
}

/** Single-process leases: correct for one instance, which is all in-memory persistence supports. */
export class InMemoryJobLease implements JobLease {
  private readonly leases = new Map<string, { owner: string; expiresAt: number }>();

  async acquire(name: string, owner: string, now: Date, ttlMs: number): Promise<boolean> {
    const current = this.leases.get(name);
    if (current && current.owner !== owner && current.expiresAt > now.getTime()) return false;
    this.leases.set(name, { owner, expiresAt: now.getTime() + ttlMs });
    return true;
  }

  async release(name: string, owner: string): Promise<void> {
    if (this.leases.get(name)?.owner === owner) this.leases.delete(name);
  }
}
