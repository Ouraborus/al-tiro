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

describe('the platform admin on the public demo (#359)', () => {
  it('is never seeded: the operator command creates it, and the judges sign in with the demo password', async () => {
    const repos = inMemoryRepositories();
    const logger = new MemoryLogger();
    const { app, ready } = composeApp(loadConfig(PUBLIC_DEMO_ENV), { logger, repositories: repos });
    await ready;
    const { baseUrl, stop } = await listen(app);
    const http = client(baseUrl);
    try {
      // The demo seed publishes the buyer, seller and reviewer, never an admin on a deployment.
      expect((await repos.merchants.list()).some((account) => account.role === 'admin')).toBe(false);
      const before = await http.post('/v1/merchant/sessions', {
        email: ADMIN_EMAIL,
        password: DEMO_ACCOUNT_PASSWORD,
      });
      expect(before.status).toBe(401);

      // The operator runs the command (the same use case the CLI composes).
      const result = await new ProvisionPlatformAdmin({
        merchants: repos.merchants,
        sessions: repos.merchantSessions,
        passwords: new ScryptPasswordHasher(),
        ids: new SequentialIds('admin'),
        clock: new FixedClock('2026-12-10T16:00:00.000Z'),
        logger,
      }).execute({ email: ADMIN_EMAIL, password: DEMO_ACCOUNT_PASSWORD });
      expect(result.ok && result.value.outcome).toBe('created');

      const signedIn = await http.post('/v1/merchant/sessions', {
        email: ADMIN_EMAIL,
        password: DEMO_ACCOUNT_PASSWORD,
      });
      expect(signedIn.status).toBe(200);
      expect((signedIn.body as { merchant: { role: string } }).merchant.role).toBe('admin');
    } finally {
      await stop();
    }
  });
});
