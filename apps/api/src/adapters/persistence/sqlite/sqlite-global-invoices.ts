import type { DatabaseSync } from 'node:sqlite';
import type { StoreId } from '@al-tiro/domain';
import type { JobLease } from '../../../application/ports/job-lease.js';
import type {
  GlobalInvoiceRecord,
  GlobalInvoiceRepository,
} from '../../../application/ports/repositories/global-invoice-repository.js';
import { decode, encode } from './json-codec.js';

/** Global invoice records (#125): JSON snapshot plus the columns the job and console query. */
export class SqliteGlobalInvoiceRepository implements GlobalInvoiceRepository {
  constructor(private readonly db: DatabaseSync) {}

  async find(storeId: StoreId, periodKey: string): Promise<GlobalInvoiceRecord | null> {
    const row = this.db
      .prepare('SELECT data FROM global_invoices WHERE store_id = ? AND period_key = ?')
      .get(storeId, periodKey) as { data: string } | undefined;
    return row ? decode<GlobalInvoiceRecord>(row.data) : null;
  }

  async listByStore(storeId: StoreId): Promise<readonly GlobalInvoiceRecord[]> {
    const rows = this.db
      .prepare('SELECT data FROM global_invoices WHERE store_id = ? ORDER BY period_start DESC, period_key')
      .all(storeId) as { data: string }[];
    return rows.map((row) => decode<GlobalInvoiceRecord>(row.data));
  }

  async hasAnyForStore(storeId: StoreId): Promise<boolean> {
    return (
      this.db.prepare('SELECT 1 FROM global_invoices WHERE store_id = ? LIMIT 1').get(storeId) !== undefined
    );
  }

  async listUnfinished(): Promise<readonly GlobalInvoiceRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT data FROM global_invoices WHERE status IN ('pending', 'blocked')
         ORDER BY period_start, store_id, period_key`,
      )
      .all() as { data: string }[];
    return rows.map((row) => decode<GlobalInvoiceRecord>(row.data));
  }

  async save(record: GlobalInvoiceRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO global_invoices (store_id, period_key, period_start, status, data)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (store_id, period_key) DO UPDATE SET
           period_start = excluded.period_start, status = excluded.status, data = excluded.data`,
      )
      .run(record.storeId, record.periodKey, record.periodStart.toISOString(), record.status, encode(record));
  }
}

/** Leases in one table; each statement is atomic, so two instances cannot both win. */
export class SqliteJobLease implements JobLease {
  constructor(private readonly db: DatabaseSync) {}

  async acquire(name: string, owner: string, now: Date, ttlMs: number): Promise<boolean> {
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO job_leases (name, owner, expires_at) VALUES (?, ?, ?)
         ON CONFLICT (name) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
         WHERE job_leases.expires_at <= ? OR job_leases.owner = excluded.owner`,
      )
      .run(name, owner, expiresAt, now.toISOString());
    return Number(result.changes) === 1;
  }

  async release(name: string, owner: string): Promise<void> {
    this.db.prepare('DELETE FROM job_leases WHERE name = ? AND owner = ?').run(name, owner);
  }
}
