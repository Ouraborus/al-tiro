import {
  MAX_MERCHANT_NAME,
  Merchant,
  merchantId,
  normalizeMerchantEmail,
  type Clock,
  type IdGenerator,
  type StoreId,
} from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { PasswordHasher } from '../../ports/password-hasher.js';
import { EmailInUseError, type MerchantRepository } from '../../ports/repositories/merchant-repository.js';
import type { StoreDirectory } from '../../ports/store-directory.js';

/** One configured reviewer: the store the account verifies and the email it signs in with. */
export interface ReviewerProvision {
  readonly storeId: StoreId;
  readonly email: string;
}

export interface ProvisionReviewersInput {
  /** `OPERATOR_REVIEWERS`: ordered `storeId=email` pairs from configuration. */
  readonly reviewers: readonly ReviewerProvision[];
  /** `OPERATOR_REVIEWER_PASSWORD`: the password every configured account signs in with. */
  readonly password: string;
}

export interface ProvisionReviewersResult {
  readonly created: number;
  /** Accounts whose password hash was rewritten because the configured secret changed. */
  readonly updated: number;
  /** Pairs left alone: unknown store, or the email already belongs to another account. */
  readonly skipped: number;
}

export interface ProvisionReviewersDependencies {
  readonly merchants: MerchantRepository;
  readonly stores: StoreDirectory;
  readonly passwords: PasswordHasher;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * Provisions operator reviewer accounts from configuration at boot (#291).
 *
 * Since the unified login (ADR-0020/ADR-0022) a reviewer is a normal account with
 * `role: 'reviewer'` and a `storeId`, and the staff routes only accept that account session. The
 * demo seed publishes one reviewer, bound to the fictional `demo` store; a deployment without
 * shell access had no way to create the reviewer of a real store, so no credential could verify a
 * receipt from the real-money store `katia`. `OPERATOR_REVIEWERS` +
 * `OPERATOR_REVIEWER_PASSWORD` close that gap without exposing a provisioning endpoint.
 *
 * The run is idempotent and safe on every boot:
 * - a configured store must exist, otherwise the pair is logged as a warning and skipped (the
 *   store may be created later, e.g. a merchant tenant onboarding after the first boot);
 * - an email nobody uses becomes a `reviewer` account bound to that store;
 * - an email already used by a reviewer of the **same** store keeps the account and only rewrites
 *   its password hash when the configured secret changed, so rotating the secret works;
 * - an email used by any other account — another role, another store — is never converted: the
 *   pair is logged as a warning and skipped.
 *
 * The plaintext password is never logged, stored or returned; only the hash the `PasswordHasher`
 * derives reaches the account. Emails may appear in warnings so an operator can fix the setup.
 */
export class ProvisionReviewers {
  constructor(private readonly deps: ProvisionReviewersDependencies) {}

  async execute(input: ProvisionReviewersInput): Promise<ProvisionReviewersResult> {
    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const reviewer of input.reviewers) {
      const store = await this.deps.stores.findById(reviewer.storeId);
      if (store === null) {
        this.deps.logger.warn('operator reviewer skipped: store not found', {
          storeId: reviewer.storeId,
          email: reviewer.email,
        });
        skipped += 1;
        continue;
      }

      const email = normalizeMerchantEmail(reviewer.email);
      const existing = await this.deps.merchants.findByEmail(email);
      if (existing === null) {
        if (await this.create(reviewer.storeId, store.name, email, input.password)) created += 1;
        else skipped += 1;
        continue;
      }
      if (existing.role !== 'reviewer' || existing.storeId !== reviewer.storeId) {
        // Never convert an account: it may be a real person's seller or buyer login.
        this.deps.logger.warn('operator reviewer skipped: email belongs to another account', {
          storeId: reviewer.storeId,
          email,
        });
        skipped += 1;
        continue;
      }
      if (await this.rotatePassword(existing, reviewer.storeId, input.password)) updated += 1;
    }

    // Counts only: no emails and, obviously, never the password.
    this.deps.logger.info('operator reviewers provisioned', { created, updated, skipped });
    return { created, updated, skipped };
  }

  /** Creates the account; `false` when another process created the same email first. */
  private async create(
    storeId: StoreId,
    storeName: string,
    email: string,
    password: string,
  ): Promise<boolean> {
    const hash = await this.deps.passwords.hash(password);
    const account = Merchant.register({
      id: merchantId(this.deps.ids.next()),
      // The display name a counter account gets from its store; operators do not provide names.
      name: `Revisor de ${storeName}`.slice(0, MAX_MERCHANT_NAME),
      email,
      password: hash,
      role: 'reviewer',
      storeId,
      now: this.deps.clock.now(),
    });
    if (!account.ok) {
      // Configuration is validated at boot; reaching this is a programming error, not a skip.
      throw new Error(`OPERATOR_REVIEWERS: the reviewer for ${storeId} is invalid (${account.error})`);
    }
    return this.save(account.value, storeId, email);
  }

  /** Rewrites the hash only when it does not already verify the configured password. */
  private async rotatePassword(existing: Merchant, storeId: StoreId, password: string): Promise<boolean> {
    if (existing.password !== null && (await this.deps.passwords.verify(password, existing.password))) {
      return false;
    }
    const hash = await this.deps.passwords.hash(password);
    const updated = Merchant.restore({ ...existing.toSnapshot(), password: hash });
    return this.save(updated, storeId, existing.email);
  }

  /** Saves, turning a lost race on the email's unique index into the same "skip" as boot. */
  private async save(account: Merchant, storeId: StoreId, email: string): Promise<boolean> {
    try {
      await this.deps.merchants.save(account);
      return true;
    } catch (error) {
      if (error instanceof EmailInUseError) {
        this.deps.logger.warn('operator reviewer skipped: email taken during provisioning', {
          storeId,
          email,
        });
        return false;
      }
      throw error;
    }
  }
}
