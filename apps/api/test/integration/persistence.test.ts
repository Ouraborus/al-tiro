import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, paymentAccount, paymentAccountSecretRefs, storeId } from '@al-tiro/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { openSqliteDatabase } from '../../src/adapters/persistence/sqlite/sqlite-database.js';
import { sqliteRepositories } from '../../src/adapters/persistence/sqlite/sqlite-repositories.js';
import { EncryptedSecretStore, type MasterKey } from '../../src/adapters/secrets/encrypted-secret-store.js';
import { SqliteSecretRecords } from '../../src/adapters/secrets/sqlite-secret-records.js';

const PEY_API_KEY = 'pey-key-0123456789abcdef';
const WEBHOOK_SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

/**
 * The production shape in one test: a file database, a merchant's payment account in the store
 * snapshot and its credentials in the encrypted secret store. Closing and reopening the file is
 * what a deploy does, and nothing may be lost or become unreadable.
 */
describe('persistence across a restart', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('keeps a merchant account and its encrypted credentials', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-persist-'));
    dirs.push(dir);
    const file = join(dir, 'al-tiro.db');
    const activeKey: MasterKey = { id: 'k1', key: randomBytes(32) };

    const account = unwrap(
      paymentAccount({
        provider: 'pey',
        apiKeyId: '01M3QMMR6X9CBVDY1SF3G8QWNW',
        bankAccountId: '01JBAVWE4NS5TGXHWGMX3KH23Q',
        secretRef: 'store/store-equipo/pey',
        webhookUrl: 'https://al-tiro.onrender.com/v1/webhooks/payments/store-equipo',
        codiStatus: 'ACTIVE',
        connectedAt: new Date('2026-12-02T12:00:00.000Z'),
      }),
    );
    const store = Store.restore({
      id: storeId('store-equipo'),
      name: 'Tienda del equipo',
      branch: null,
      entryCode: 'equipo',
      paymentMode: 'live',
      createdAt: new Date(0),
      paymentAccount: account,
    });
    const refs = paymentAccountSecretRefs(account);

    const first = openSqliteDatabase(file);
    await sqliteRepositories(first).stores.save(store);
    const secrets = new EncryptedSecretStore({ records: new SqliteSecretRecords(first), activeKey });
    expect(await secrets.put(refs.apiKey, PEY_API_KEY)).toEqual({ ok: true, value: undefined });
    expect(await secrets.put(refs.webhookSecret, WEBHOOK_SECRET)).toEqual({ ok: true, value: undefined });
    first.close();

    const reopened = openSqliteDatabase(file);
    const restored = await sqliteRepositories(reopened).stores.findById(storeId('store-equipo'));
    const reopenedSecrets = new EncryptedSecretStore({
      records: new SqliteSecretRecords(reopened),
      activeKey,
    });

    expect(restored?.paymentAccount).toEqual(account);
    expect(restored?.paymentMode).toBe('live');
    expect(await reopenedSecrets.get(refs.apiKey)).toEqual({ ok: true, value: PEY_API_KEY });
    expect(await reopenedSecrets.get(refs.webhookSecret)).toEqual({ ok: true, value: WEBHOOK_SECRET });
    reopened.close();
  });
});
