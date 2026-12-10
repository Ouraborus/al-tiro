import { Merchant, merchantId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { ScryptPasswordHasher } from '../../src/adapters/crypto/scrypt-password-hasher.js';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { ProvisionPlatformAdmin } from '../../src/application/use-cases/admin/provision-platform-admin.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { DEMO_ACCOUNT_PASSWORD } from '../../src/main/seed/demo-sales.js';
import { client, listen } from './support.js';
import { FixedClock, SequentialIds } from '@al-tiro/testing';

/** The public demo: real payment adapters, debug environment, demonstration data on (#359). */
const PUBLIC_DEMO_ENV = {
  ADAPTERS: 'production',
  APP_ENV: 'debug',
  SEED_DEMO_SALES: 'true',
  RECEIPT_HMAC_SECRET: 'x'.repeat(40),
  PEY_API_KEY: 'key',
  PEY_WEBHOOK_SECRET: 'whsec_test',
  SECRETS_MASTER_KEY: Buffer.alloc(32, 3).toString('base64'),
};

const ADMIN_EMAIL = 'admin@al-tiro.mx';
const OWN_PASSWORD = 'una-clave-larga-y-propia';

describe('the platform admin on the public demo (#359)', () => {
  it('locks the published admin password on deploy, and the admin command opens it again', async () => {
    const repos = inMemoryRepositories();
    const passwords = new ScryptPasswordHasher();
    // The account the demo seed created before #359, with the README's password.
    const legacy = Merchant.register({
      id: merchantId('merchant-demo-admin'),
      name: 'Administración de demostración',
      email: ADMIN_EMAIL,
      password: await passwords.hash(DEMO_ACCOUNT_PASSWORD),
      role: 'admin',
      now: new Date('2026-12-08T12:00:00.000Z'),
    });
    if (!legacy.ok) throw new Error(legacy.error);
    await repos.merchants.save(legacy.value);

    const logger = new MemoryLogger();
    const { app, ready } = composeApp(loadConfig(PUBLIC_DEMO_ENV), { logger, repositories: repos });
    await ready;
    const { baseUrl, stop } = await listen(app);
    const http = client(baseUrl);
    try {
      // The published credentials no longer open the platform view.
      const published = await http.post('/v1/merchant/sessions', {
        email: ADMIN_EMAIL,
        password: DEMO_ACCOUNT_PASSWORD,
      });
      expect(published.status).toBe(401);
      // The seed did not bring back an admin with the published password either.
      expect((await repos.merchants.list()).filter((account) => account.role === 'admin')).toHaveLength(1);

      // The operator runs the command (same use case the CLI composes).
      const result = await new ProvisionPlatformAdmin({
        merchants: repos.merchants,
        sessions: repos.merchantSessions,
        passwords,
        ids: new SequentialIds('admin'),
        clock: new FixedClock('2026-12-10T16:00:00.000Z'),
        logger,
        publishedPasswords: [DEMO_ACCOUNT_PASSWORD],
      }).execute({ email: ADMIN_EMAIL, password: OWN_PASSWORD });
      expect(result.ok && result.value.outcome).toBe('updated');

      const signedIn = await http.post('/v1/merchant/sessions', {
        email: ADMIN_EMAIL,
        password: OWN_PASSWORD,
      });
      expect(signedIn.status).toBe(200);
      expect((signedIn.body as { merchant: { role: string } }).merchant.role).toBe('admin');
    } finally {
      await stop();
    }
  });
});
