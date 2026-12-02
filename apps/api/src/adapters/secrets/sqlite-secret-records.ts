import type { DatabaseSync } from 'node:sqlite';
import type { EncryptedSecretRecord, SecretRecords } from './secret-records.js';

/**
 * `SecretRecords` in SQLite. The adapter owns its table and creates it idempotently, so the
 * secrets schema evolves apart from the aggregate migrations (`persistence/sqlite/migrations.ts`).
 * Rows hold only ciphertext, nonce, tag and master key id. The ref is the tenant-scoped key.
 */
export class SqliteSecretRecords implements SecretRecords {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS secret_records (
      ref         TEXT PRIMARY KEY,
      key_id      TEXT NOT NULL,
      iv          TEXT NOT NULL,
      ciphertext  TEXT NOT NULL,
      auth_tag    TEXT NOT NULL
    ) STRICT;`);
  }

  async find(ref: string): Promise<EncryptedSecretRecord | null> {
    const row = this.db
      .prepare('SELECT ref, key_id, iv, ciphertext, auth_tag FROM secret_records WHERE ref = ?')
      .get(ref) as
      { ref: string; key_id: string; iv: string; ciphertext: string; auth_tag: string } | undefined;
    if (!row) return null;
    return { ref: row.ref, keyId: row.key_id, iv: row.iv, ciphertext: row.ciphertext, authTag: row.auth_tag };
  }

  async save(record: EncryptedSecretRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO secret_records (ref, key_id, iv, ciphertext, auth_tag) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (ref) DO UPDATE SET
           key_id = excluded.key_id, iv = excluded.iv,
           ciphertext = excluded.ciphertext, auth_tag = excluded.auth_tag`,
      )
      .run(record.ref, record.keyId, record.iv, record.ciphertext, record.authTag);
  }

  async remove(ref: string): Promise<void> {
    this.db.prepare('DELETE FROM secret_records WHERE ref = ?').run(ref);
  }
}
