import {
  Merchant,
  MerchantSession,
  merchantId,
  type MerchantId,
  type MerchantPassword,
} from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { PasswordHasher } from '../../../src/application/ports/password-hasher.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { LockPublishedAdminPassword } from '../../../src/application/use-cases/admin/lock-published-admin-password.js';
import { ProvisionPlatformAdmin } from '../../../src/application/use-cases/admin/provision-platform-admin.js';

const PUBLISHED = 'al-tiro-demo';
const STRONG = 'una-clave-larga-y-propia';

/** Deterministic and reversible on purpose: the tests check which plaintext was hashed. */
class PlainHasher implements PasswordHasher {
  readonly hashed: string[] = [];

  async hash(password: string): Promise<MerchantPassword> {
    this.hashed.push(password);
    return { hash: `hash(${password})`, salt: 'salt' };
  }

  async verify(password: string, stored: MerchantPassword): Promise<boolean> {
    return stored.hash === `hash(${password})`;
  }
}

describe('the platform admin (#359)', () => {
  let repos: Repositories;
  let hasher: PlainHasher;
  let logger: MemoryLogger;
  const clock = new FixedClock('2026-12-10T16:00:00.000Z');

  const provision = () =>
    new ProvisionPlatformAdmin({
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      passwords: hasher,
      ids: new SequentialIds('admin'),
      clock,
      logger,
      publishedPasswords: [PUBLISHED],
    });

  const lock = () =>
    new LockPublishedAdminPassword({
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      passwords: hasher,
      clock,
      logger,
      publishedPassword: PUBLISHED,
    });

  const account = async (
    id: string,
    email: string,
    role: 'admin' | 'buyer' | 'seller',
    password = PUBLISHED,
  ): Promise<Merchant> => {
    const created = Merchant.register({
      id: merchantId(id),
      name: 'Cuenta de prueba',
      email,
      password: await hasher.hash(password),
      role,
      now: clock.now(),
    });
    if (!created.ok) throw new Error(created.error);
    await repos.merchants.save(created.value);
    return created.value;
  };

  const openSession = async (owner: MerchantId, seed: string): Promise<string> => {
    const tokenHash = seed.repeat(64).slice(0, 64);
    const session = MerchantSession.issue({ merchantId: owner, tokenHash, now: clock.now() });
    if (!session.ok) throw new Error(session.error);
    await repos.merchantSessions.save(session.value);
    return tokenHash;
  };

  beforeEach(() => {
    repos = inMemoryRepositories();
    hasher = new PlainHasher();
    logger = new MemoryLogger();
  });

  describe('provisioning', () => {
    it('creates the admin when no account has the email', async () => {
      const result = await provision().execute({ email: ' Admin@Al-Tiro.mx ', password: STRONG });

      expect(result.ok && result.value.outcome).toBe('created');
      const stored = await repos.merchants.findByEmail('admin@al-tiro.mx');
      expect(stored?.role).toBe('admin');
      expect(stored?.password).toEqual({ hash: `hash(${STRONG})`, salt: 'salt' });
      // The plaintext never reaches a log line.
      expect(JSON.stringify(logger.entries)).not.toContain(STRONG);
    });

    it('resets the existing admin, re-enables it and closes its sessions', async () => {
      const admin = await account('merchant-demo-admin', 'admin@al-tiro.mx', 'admin');
      await repos.merchants.save(admin.disable(clock.now()));
      const token = await openSession(admin.id, 'a');

      const result = await provision().execute({ email: 'admin@al-tiro.mx', password: STRONG });

      expect(result.ok && result.value).toEqual({ outcome: 'updated', accountId: admin.id });
      const stored = await repos.merchants.findById(admin.id);
      expect(stored?.isDisabled).toBe(false);
      expect(stored?.password).toEqual({ hash: `hash(${STRONG})`, salt: 'salt' });
      expect(await repos.merchantSessions.findByTokenHash(token)).toBeNull();
    });

    it('refuses short and published passwords', async () => {
      expect(await provision().execute({ email: 'admin@al-tiro.mx', password: 'corta-123' })).toEqual({
        ok: false,
        error: 'weak-password',
      });
      // Twelve characters, but it is the README's demo password.
      expect(await provision().execute({ email: 'admin@al-tiro.mx', password: PUBLISHED })).toEqual({
        ok: false,
        error: 'published-password',
      });
      expect(await repos.merchants.findByEmail('admin@al-tiro.mx')).toBeNull();
    });

    it('never converts a buyer, seller or reviewer into the admin', async () => {
      await account('merchant-shopper', 'compras@ejemplo.mx', 'buyer');

      expect(await provision().execute({ email: 'compras@ejemplo.mx', password: STRONG })).toEqual({
        ok: false,
        error: 'email-belongs-to-another-role',
      });
      expect((await repos.merchants.findByEmail('compras@ejemplo.mx'))?.role).toBe('buyer');
    });

    it('keeps the platform at exactly one enabled admin', async () => {
      await account('merchant-admin-1', 'admin@al-tiro.mx', 'admin', STRONG);

      expect(await provision().execute({ email: 'otra@al-tiro.mx', password: STRONG })).toEqual({
        ok: false,
        error: 'another-admin-exists',
      });
      expect(await repos.merchants.findByEmail('otra@al-tiro.mx')).toBeNull();
    });

    it('refuses an invalid email', async () => {
      expect(await provision().execute({ email: 'admin', password: STRONG })).toEqual({
        ok: false,
        error: 'invalid-email',
      });
    });
  });

  describe('locking the published demo password at boot', () => {
    it('locks an admin that still uses the published password and closes its sessions', async () => {
      const admin = await account('merchant-demo-admin', 'admin@al-tiro.mx', 'admin');
      const token = await openSession(admin.id, 'b');

      expect(await lock().execute()).toBe(1);

      expect((await repos.merchants.findById(admin.id))?.isDisabled).toBe(true);
      expect(await repos.merchantSessions.findByTokenHash(token)).toBeNull();
      expect(logger.entries.some((entry) => entry.level === 'warn')).toBe(true);
    });

    it('leaves an admin with its own password, and every other role, alone', async () => {
      const admin = await account('merchant-admin', 'admin@al-tiro.mx', 'admin', STRONG);
      const seller = await account('merchant-seller', 'demo@al-tiro.mx', 'seller');

      expect(await lock().execute()).toBe(0);

      expect((await repos.merchants.findById(admin.id))?.isDisabled).toBe(false);
      expect((await repos.merchants.findById(seller.id))?.isDisabled).toBe(false);
    });

    it('is idempotent and lets the command unlock the account afterwards', async () => {
      await account('merchant-demo-admin', 'admin@al-tiro.mx', 'admin');
      await lock().execute();
      expect(await lock().execute()).toBe(0);

      await provision().execute({ email: 'admin@al-tiro.mx', password: STRONG });
      expect((await repos.merchants.findByEmail('admin@al-tiro.mx'))?.isDisabled).toBe(false);
      expect(await lock().execute()).toBe(0);
    });
  });
});
