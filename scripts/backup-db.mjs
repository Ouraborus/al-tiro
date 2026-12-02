#!/usr/bin/env node
/**
 * Consistent snapshot of the SQLite database, on the same disk by default:
 *
 *   DATABASE_PATH=/var/data/al-tiro.db npm run db:backup
 *
 * `VACUUM INTO` writes a transactionally consistent copy without stopping the API, so it is safe
 * to run from the Render shell while the demo is live. Old snapshots are pruned, newest kept.
 *
 * A copy on the same disk protects against a bad migration or a mistaken write. It does not
 * protect against losing the disk: download one offsite now and then (docs/OPERATIONS.md).
 */
import { mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const source = process.env.DATABASE_PATH?.trim();
if (!source || source === ':memory:') {
  console.error('DATABASE_PATH must point to the SQLite file (a in-memory database has no backup)');
  process.exit(1);
}

const keep = Number(process.env.BACKUP_KEEP ?? 14);
if (!Number.isInteger(keep) || keep < 1) {
  console.error('BACKUP_KEEP must be a positive integer');
  process.exit(1);
}

const dir = resolve(dirname(source), 'backups');
mkdirSync(dir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = join(dir, `al-tiro-${stamp}.db`);
const db = new DatabaseSync(source);
try {
  // The target must not exist: SQLite refuses to overwrite, and the timestamp keeps it unique.
  db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
} finally {
  db.close();
}

const snapshots = readdirSync(dir)
  .filter((name) => name.startsWith('al-tiro-') && name.endsWith('.db'))
  .sort();
for (const old of snapshots.slice(0, Math.max(0, snapshots.length - keep))) {
  unlinkSync(join(dir, old));
}

console.log(`backup written: ${target}`);
console.log(`kept ${Math.min(snapshots.length, keep)} snapshot(s) in ${dir}`);
