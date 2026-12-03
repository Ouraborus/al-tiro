import {
  clearPreviousWebhookSecret,
  previousWebhookSecretExpiresAt,
  paymentAccountSecretRefs,
  type Clock,
  type Store,
} from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import type { SecretStore } from '../../ports/secret-store.js';

export interface CleanupRetiredWebhookSecretsDependencies {
  readonly stores: StoreRepository;
  readonly secrets: SecretStore;
  readonly clock: Clock;
  readonly logger?: Logger;
  /**
   * The configured overlap window, so the job drops the ref exactly when the parsers stop
   * accepting it. Defaults to the domain's 24 h.
   */
  readonly overlapMs?: number;
}

/**
 * Scheduled maintenance for rotations (#109, ADR-0010): deletes the retired webhook secret of
 * every store whose overlap window closed, and clears the account's `previousWebhookSecretRetiredAt`
 * so the DTO stops advertising a deadline for a secret that no longer exists.
 *
 * The retired secret must not outlive its window: keeping it would keep a leaked secret valid
 * forever, which defeats the point of rotating. Deleting and clearing are idempotent — a retry
 * after a crash (ref deleted, save missed) just re-deletes and saves — and the job runs once at
 * boot and then hourly, so an instance that was down catches up.
 *
 * Only refs and ids are logged, never a secret. A store whose secret cannot be deleted is left
 * untouched for the next run instead of blocking every other store.
 */
export class CleanupRetiredWebhookSecrets {
  constructor(private readonly deps: CleanupRetiredWebhookSecretsDependencies) {}

  /** `scanned` stores had an account; `cleaned` had an expired retired secret that was dropped. */
  async execute(): Promise<{ scanned: number; cleaned: number }> {
    const now = this.deps.clock.now();
    let scanned = 0;
    let cleaned = 0;

    for (const store of await this.deps.stores.list()) {
      const account = store.paymentAccount;
      if (account === null) continue;
      scanned += 1;

      const expiresAt = previousWebhookSecretExpiresAt(account, this.deps.overlapMs);
      if (expiresAt === null || now.getTime() < expiresAt.getTime()) continue;

      const refs = paymentAccountSecretRefs(account);
      const deleted = await this.deps.secrets.delete(refs.previousWebhookSecret);
      if (!deleted.ok) {
        this.deps.logger?.warn('could not delete a retired webhook secret; will retry', {
          storeId: store.id,
          secretRef: account.secretRef,
          previousWebhookSecretRef: refs.previousWebhookSecret,
          reason: deleted.error,
        });
        continue;
      }

      await this.saveCleared(store);
      cleaned += 1;
      this.deps.logger?.info('retired webhook secret deleted', {
        storeId: store.id,
        secretRef: account.secretRef,
        previousWebhookSecretRef: refs.previousWebhookSecret,
        apiKeyId: account.apiKeyId,
        retiredAt: account.previousWebhookSecretRetiredAt?.toISOString() ?? null,
      });
    }

    return { scanned, cleaned };
  }

  private async saveCleared(store: Store): Promise<void> {
    const account = store.paymentAccount;
    if (account === null) return;
    const cleared = clearPreviousWebhookSecret(account);
    if (cleared === account) return;
    await this.deps.stores.save(store.connectPaymentAccount(cleared));
  }
}
