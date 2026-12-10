import {
  Merchant,
  err,
  isValidMerchantEmail,
  merchantId,
  normalizeMerchantEmail,
  ok,
  type Clock,
  type IdGenerator,
  type MerchantId,
  type Result,
} from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { PasswordHasher } from '../../ports/password-hasher.js';
import type { MerchantRepository } from '../../ports/repositories/merchant-repository.js';
import type { MerchantSessionRepository } from '../../ports/repositories/merchant-session-repository.js';

/**
 * Longer than the sign-up minimum on purpose: this account reads every store and every seller's
 * and reviewer's email (#344), so it gets a stronger floor than a shopper account.
 */
export const MIN_PLATFORM_ADMIN_PASSWORD_LENGTH = 12;

/** The display name of the platform admin, the Al Tiro team (ADR-0020). */
export const PLATFORM_ADMIN_NAME = 'Administración Al Tiro';

export type ProvisionPlatformAdminError =
  | 'invalid-email'
  | 'weak-password'
  | 'published-password'
  | 'email-belongs-to-another-role'
  | 'another-admin-exists';

export interface ProvisionPlatformAdminInput {
  readonly email: string;
  /** Plaintext only for the duration of the call: hashed, never logged, stored or returned. */
  readonly password: string;
}

export interface ProvisionPlatformAdminResult {
  readonly outcome: 'created' | 'updated';
  readonly accountId: MerchantId;
}

export interface ProvisionPlatformAdminDependencies {
  readonly merchants: MerchantRepository;
  readonly sessions: MerchantSessionRepository;
  readonly passwords: PasswordHasher;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Passwords that were ever published (the demo accounts' one): never accepted here. */
  readonly publishedPasswords: readonly string[];
}

/**
 * Creates the one platform admin or resets its password (#359). Run by an operator through the
 * API's admin command, never through HTTP: nobody can choose the admin role at sign-up
 * (ADR-0020), and the deployment's configuration does not carry it either.
 *
 * - No account has the email → a new `admin` account.
 * - The email is the admin → new password hash, re-enabled (the boot locks an admin that still
 *   used the published demo password) and every open session closed, so a leaked session dies.
 * - The email belongs to a buyer, seller or reviewer → refused: a role is never converted.
 * - Another enabled admin exists → refused: for now the platform has exactly one admin.
 */
export class ProvisionPlatformAdmin {
  constructor(private readonly deps: ProvisionPlatformAdminDependencies) {}

  async execute(
    input: ProvisionPlatformAdminInput,
  ): Promise<Result<ProvisionPlatformAdminResult, ProvisionPlatformAdminError>> {
    const email = normalizeMerchantEmail(input.email);
    if (!isValidMerchantEmail(email)) return err('invalid-email');
    if (input.password.length < MIN_PLATFORM_ADMIN_PASSWORD_LENGTH) return err('weak-password');
    if (this.deps.publishedPasswords.includes(input.password)) return err('published-password');

    const accounts = await this.deps.merchants.list();
    const otherAdmin = accounts.find(
      (account) => account.role === 'admin' && account.email !== email && !account.isDisabled,
    );
    if (otherAdmin) return err('another-admin-exists');

    const password = await this.deps.passwords.hash(input.password);
    const existing = await this.deps.merchants.findByEmail(email);

    if (existing !== null) {
      if (existing.role !== 'admin') return err('email-belongs-to-another-role');
      const updated = Merchant.restore({ ...existing.toSnapshot(), password, disabledAt: null });
      await this.deps.merchants.save(updated);
      await this.deps.sessions.deleteByMerchantId(existing.id);
      this.deps.logger.info('platform admin provisioned', { accountId: existing.id, outcome: 'updated' });
      return ok({ outcome: 'updated', accountId: existing.id });
    }

    const created = Merchant.register({
      id: merchantId(this.deps.ids.next()),
      name: PLATFORM_ADMIN_NAME,
      email,
      password,
      role: 'admin',
      now: this.deps.clock.now(),
    });
    // The inputs were validated above; reaching this is a programming error.
    if (!created.ok) throw new Error(`platform admin is invalid (${created.error})`);
    await this.deps.merchants.save(created.value);
    this.deps.logger.info('platform admin provisioned', { accountId: created.value.id, outcome: 'created' });
    return ok({ outcome: 'created', accountId: created.value.id });
  }
}
