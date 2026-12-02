import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { MIGRATIONS } from '../../../src/adapters/persistence/sqlite/migrations.js';
import {
  openSqliteDatabase,
  schemaVersion,
} from '../../../src/adapters/persistence/sqlite/sqlite-database.js';
import {
  EncryptedSecretStore,
  type MasterKey,
} from '../../../src/adapters/secrets/encrypted-secret-store.js';
import { EnvSecretStore } from '../../../src/adapters/secrets/env-secret-store.js';
import {
  InMemorySecretRecords,
  type EncryptedSecretRecord,
  type SecretRecords,
} from '../../../src/adapters/secrets/secret-records.js';
import { SqliteSecretRecords } from '../../../src/adapters/secrets/sqlite-secret-records.js';

const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
const REF = 'store/store-katia/pey-webhook-secret';
const key = (id: string): MasterKey => ({ id, key: randomBytes(32) });

/** Flips one bit in a base64 field, keeping it valid base64. */
const flip = (b64: string): string => {
  const bytes = Buffer.from(b64, 'base64');
  bytes[0] = (bytes[0] ?? 0) ^ 0x01;
  return bytes.toString('base64');
};

async function storedRecord(records: SecretRecords, ref = REF): Promise<EncryptedSecretRecord> {
  const record = await records.find(ref);
  if (!record) throw new Error('record missing');
  return record;
}

function setup(options: { previousKeys?: MasterKey[]; activeKey?: MasterKey } = {}) {
  const records = new InMemorySecretRecords();
  const logger = new MemoryLogger();
  const activeKey = options.activeKey ?? key('k1');
  const store = new EncryptedSecretStore({
    records,
    activeKey,
    previousKeys: options.previousKeys ?? [],
    logger,
  });
  return { records, logger, store, activeKey };
}

describe('EncryptedSecretStore', () => {
  it('stores ciphertext, a 96-bit IV, a 128-bit tag and the key id, never the plaintext', async () => {
    const { records, store } = setup();
    await store.put(REF, SECRET);
    const record = await storedRecord(records);
    expect(record.keyId).toBe('k1');
    expect(Buffer.from(record.iv, 'base64')).toHaveLength(12);
    expect(Buffer.from(record.authTag, 'base64')).toHaveLength(16);
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain(SECRET);
    expect(serialized).not.toContain(Buffer.from(SECRET).toString('base64'));
    expect(serialized).not.toContain(Buffer.from(SECRET).toString('hex'));
  });

  it('uses a fresh IV for every write, so equal values never produce equal records', async () => {
    const { records, store } = setup();
    await store.put(REF, SECRET);
    const first = await storedRecord(records);
    await store.put(REF, SECRET);
    const second = await storedRecord(records);
    expect(second.iv).not.toBe(first.iv);
    expect(second.ciphertext).not.toBe(first.ciphertext);
  });

  it.each(['ciphertext', 'authTag', 'iv'] as const)(
    'answers corrupted when the %s is tampered',
    async (field) => {
      const { records, store } = setup();
      await store.put(REF, SECRET);
      const record = await storedRecord(records);
      await records.save({ ...record, [field]: flip(record[field]) });
      expect(await store.get(REF)).toEqual({ ok: false, error: 'corrupted' });
    },
  );

  it.each([
    ['iv', 'AAAA'],
    ['authTag', 'AAAA'],
    ['ciphertext', 'not base64!'],
  ] as const)('answers corrupted when the %s is malformed', async (field, value) => {
    const { records, store } = setup();
    await store.put(REF, SECRET);
    await records.save({ ...(await storedRecord(records)), [field]: value });
    expect(await store.get(REF)).toEqual({ ok: false, error: 'corrupted' });
  });

  it('answers corrupted for a record moved under another ref (the ref is the AAD)', async () => {
    const { records, store } = setup();
    await store.put(REF, SECRET);
    const other = 'store/store-demo/pey-webhook-secret';
    await records.save({ ...(await storedRecord(records)), ref: other });
    expect(await store.get(other)).toEqual({ ok: false, error: 'corrupted' });
  });

  it('answers corrupted when a record claims the wrong key id', async () => {
    const k0 = key('k0');
    const { records, store } = setup({ previousKeys: [k0] });
    await store.put(REF, SECRET);
    await records.save({ ...(await storedRecord(records)), keyId: 'k0' });
    expect(await store.get(REF)).toEqual({ ok: false, error: 'corrupted' });
  });

  it('still decrypts values written with a previous master key after rotation', async () => {
    const k1 = key('k1');
    const before = setup({ activeKey: k1 });
    await before.store.put(REF, SECRET);

    const k2 = key('k2');
    const rotated = new EncryptedSecretStore({ records: before.records, activeKey: k2, previousKeys: [k1] });
    expect(await rotated.get(REF)).toEqual({ ok: true, value: SECRET });

    // Re-writing re-encrypts under the active key.
    await rotated.put(REF, SECRET);
    expect((await storedRecord(before.records)).keyId).toBe('k2');
    expect(await new EncryptedSecretStore({ records: before.records, activeKey: k2 }).get(REF)).toEqual({
      ok: true,
      value: SECRET,
    });
  });

  it('answers unavailable when the record was encrypted with a key that is no longer configured', async () => {
    const before = setup({ activeKey: key('k0') });
    await before.store.put(REF, SECRET);
    const logger = new MemoryLogger();
    const after = new EncryptedSecretStore({ records: before.records, activeKey: key('k1'), logger });
    expect(await after.get(REF)).toEqual({ ok: false, error: 'unavailable' });
    expect(logger.entries[0]?.context).toEqual({ ref: REF, keyId: 'k0' });
  });

  it('a different key with the same id cannot decrypt', async () => {
    const before = setup();
    await before.store.put(REF, SECRET);
    const impostor = new EncryptedSecretStore({ records: before.records, activeKey: key('k1') });
    expect(await impostor.get(REF)).toEqual({ ok: false, error: 'corrupted' });
  });

  it('turns storage failures into unavailable instead of throwing', async () => {
    const failing: SecretRecords = {
      find: () => Promise.reject(new Error(`disk I/O error near ${SECRET}`)),
      save: () => Promise.reject(new Error('disk full')),
      remove: () => Promise.reject(new Error('locked')),
    };
    const logger = new MemoryLogger();
    const store = new EncryptedSecretStore({ records: failing, activeKey: key('k1'), logger });
    expect(await store.get(REF)).toEqual({ ok: false, error: 'unavailable' });
    expect(await store.put(REF, SECRET)).toEqual({ ok: false, error: 'unavailable' });
    expect(await store.delete(REF)).toEqual({ ok: false, error: 'unavailable' });
    expect(logger.entries.map((e) => e.context['operation'])).toEqual(['read', 'write', 'delete']);
    expect(JSON.stringify(logger.entries)).not.toContain(SECRET);
  });

  it('never writes a secret value to the logger', async () => {
    const { records, store, logger } = setup();
    await store.put(REF, SECRET);
    await store.get(REF);
    const record = await storedRecord(records);
    await records.save({ ...record, ciphertext: flip(record.ciphertext) });
    await store.get(REF);
    await records.save({ ...record, keyId: 'gone' });
    await store.get(REF);
    await store.delete(REF);

    expect(logger.entries.length).toBeGreaterThan(0);
    const output = JSON.stringify(logger.entries);
    expect(output).not.toContain(SECRET);
    expect(output).not.toContain(record.ciphertext);
  });

  it('keeps its own copy of the key material', async () => {
    const activeKey = key('k1');
    const previous = key('k0');
    const records = new InMemorySecretRecords();
    const store = new EncryptedSecretStore({ records, activeKey, previousKeys: [previous] });
    const original = Buffer.from(activeKey.key);
    await store.put(REF, SECRET);
    (activeKey.key as Buffer).fill(0);
    (previous.key as Buffer).fill(0);

    expect(await store.get(REF)).toEqual({ ok: true, value: SECRET });
    await store.put(REF, SECRET);
    const reader = new EncryptedSecretStore({ records, activeKey: { id: 'k1', key: original } });
    expect(await reader.get(REF)).toEqual({ ok: true, value: SECRET });
  });

  it('refuses misconfigured master keys at construction', () => {
    const records = new InMemorySecretRecords();
    expect(
      () => new EncryptedSecretStore({ records, activeKey: { id: 'k1', key: randomBytes(16) } }),
    ).toThrow(/must be 32 bytes/);
    expect(() => new EncryptedSecretStore({ records, activeKey: { id: '', key: randomBytes(32) } })).toThrow(
      /must not be empty/,
    );
    expect(
      () => new EncryptedSecretStore({ records, activeKey: key('k1'), previousKeys: [key('k1')] }),
    ).toThrow(/Duplicate master key id k1/);
  });
});

describe('SqliteSecretRecords', () => {
  it('uses the secret_records table created by the numbered migrations', async () => {
    const db = openSqliteDatabase(':memory:');
    expect(schemaVersion(db)).toBe(MIGRATIONS.at(-1)?.version);
    expect(MIGRATIONS.find((m) => m.name === 'secret records')?.version).toBe(5);
    const columns = db.prepare('PRAGMA table_info(secret_records)').all() as { name: string }[];
    expect(columns.map((c) => c.name)).toEqual(['ref', 'key_id', 'iv', 'ciphertext', 'auth_tag']);

    const store = new EncryptedSecretStore({ records: new SqliteSecretRecords(db), activeKey: key('k1') });
    await store.put(REF, SECRET);
    expect(db.prepare('SELECT ref FROM secret_records WHERE key_id = ?').all('k1')).toEqual([{ ref: REF }]);
    db.close();
  });

  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('persists across reopening the file and never writes plaintext to disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-secrets-'));
    dirs.push(dir);
    const file = join(dir, 'secrets.db');
    const activeKey = key('k1');

    const first = openSqliteDatabase(file);
    await new EncryptedSecretStore({ records: new SqliteSecretRecords(first), activeKey }).put(REF, SECRET);
    const rows = first.prepare('SELECT * FROM secret_records').all();
    expect(JSON.stringify(rows)).not.toContain(SECRET);
    first.close();

    for (const name of ['secrets.db', 'secrets.db-wal']) {
      try {
        expect(readFileSync(join(dir, name)).includes(Buffer.from(SECRET))).toBe(false);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }

    const reopened = openSqliteDatabase(file);
    const store = new EncryptedSecretStore({ records: new SqliteSecretRecords(reopened), activeKey });
    expect(await store.get(REF)).toEqual({ ok: true, value: SECRET });
    reopened.close();
  });
});

describe('EnvSecretStore', () => {
  it('rejects a malformed ref in its mapping at construction', () => {
    expect(() => new EnvSecretStore({}, { 'bad ref': 'PEY_API_KEY' })).toThrow(/Invalid secret ref/);
  });

  it('reads each variable once, at construction', async () => {
    const env: NodeJS.ProcessEnv = { PEY_API_KEY: 'first' };
    const store = new EnvSecretStore(env, { 'store/store-katia/pey-api-key': 'PEY_API_KEY' });
    env['PEY_API_KEY'] = 'second';
    expect(await store.get('store/store-katia/pey-api-key')).toEqual({ ok: true, value: 'first' });
  });
});
