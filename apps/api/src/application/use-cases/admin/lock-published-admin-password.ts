import type { Clock } from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { PasswordHasher } from '../../ports/password-hasher.js';
import type { MerchantRepository } from '../../ports/repositories/merchant-repository.js';
import type { MerchantSessionRepository } from '../../ports/repositories/merchant-session-repository.js';

export interface LockPublishedAdminPasswordDependencies {
  readonly merchants: MerchantRepository;
  readonly sessions: MerchantSessionRepository;
  readonly passwords: PasswordHasher;
  readonly clock: Clock;
  readonly logger: Logger;
  /** The demo accounts' password, published in the README until #359. */
  readonly publishedPassword: string;
}

/** What the operator runs to set the admin's own password (documented in docs/OPERATIONS.md). */
export const ADMIN_COMMAND = 'node apps/api/dist/main/admin-cli.js <email>';

/**
 * Locks every enabled admin whose password is still the published demo one (#359).
 *
 * Until #359 the demo seed created `admin@al-tiro.mx` with the README's password, and the admin
 * reads every seller's and reviewer's email. Disabling (not clearing the password) matters: a
 * passwordless account could be claimed by whoever proves the address with Google (ADR-0012). The
 * account stays locked until the operator sets a password with the admin command, and its open
 * sessions are closed now, so a session opened with the public password dies with the deploy.
 *
 * Idempotent: a locked or re-provisioned admin is left alone.
 */
export class LockPublishedAdminPassword {
  constructor(private readonly deps: LockPublishedAdminPasswordDependencies) {}

  async execute(): Promise<number> {
    let locked = 0;
    for (const account of await this.deps.merchants.list()) {
      if (account.role !== 'admin' || account.isDisabled || account.password === null) continue;
      if (!(await this.deps.passwords.verify(this.deps.publishedPassword, account.password))) continue;
      await this.deps.merchants.save(account.disable(this.deps.clock.now()));
      await this.deps.sessions.deleteByMerchantId(account.id);
      this.deps.logger.warn('platform admin locked: it still used the published demo password', {
        accountId: account.id,
        command: ADMIN_COMMAND,
      });
      locked += 1;
    }
    return locked;
  }
}
