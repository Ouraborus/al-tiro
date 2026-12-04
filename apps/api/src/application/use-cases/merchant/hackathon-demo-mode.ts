/**
 * HACKATHON(#31): remove after Hackatón México 2026
 *
 * Hackathon demo mode for a merchant's payment account. During Hackatón México 2026 a store
 * outside the `LivePaymentsPolicy` (every store but the team's own, by default) never uses its
 * merchant's credentials with pey: the hackathon rules tie the project to one team member's
 * credentials (§8.1), so a third party's key is never sent to pey, stored or logged.
 *
 * Connect, refresh and rotate still play the whole flow, so the merchant experience is the real
 * one: the key is checked by the **simulated** verifier (the in-memory adapter `ADAPTERS=fake`
 * uses), the per-store webhook URL is shown, and the account reaches a simulated `ACTIVE` state.
 * The store stays `demo`, so its payments settle through the simulated provider exactly like the
 * `demo` store's.
 *
 * After the hackathon: delete this file and the branches that call it (`grep` the marker), and
 * let the use cases verify every store with the real `PaymentAccountVerifier`.
 */
import {
  err,
  isValidPaymentAccountId,
  ok,
  paymentAccountSecretRefs,
  type CodiStatus,
  type PaymentAccount,
  type Result,
} from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { SecretStore } from '../../ports/secret-store.js';

/** The CoDi status a simulated account reaches at once: nothing waits on a real bank. */
export const SIMULATED_CODI_STATUS: CodiStatus = 'ACTIVE';

/**
 * The ids a merchant typed are checked for shape, like the real path does, so a typo answers the
 * same `validation-failed`. They are not kept: a simulated account carries no pey identifiers, so
 * no pey delivery is ever routed to the store by account, and the simulated provider's webhooks
 * (which carry no account) settle at once instead of failing an account check.
 */
export function validSubmittedIds(...ids: readonly (string | null)[]): boolean {
  return ids.every((id) => {
    const value = id?.trim() || null;
    return value === null || isValidPaymentAccountId(value);
  });
}

/**
 * Deletes whatever credentials this account's refs hold. A store connected before the policy may
 * still have a third party's key stored; the first demo-mode connect or rotate drops it, so it is
 * never kept, even unused. Deleting is idempotent: a store with nothing stored is a no-op.
 */
export async function forgetStoredCredentials(
  secrets: SecretStore,
  account: Pick<PaymentAccount, 'secretRef'>,
  logger?: Logger,
): Promise<Result<void, 'internal-error'>> {
  const refs = paymentAccountSecretRefs(account);
  for (const ref of [refs.apiKey, refs.webhookSecret, refs.previousWebhookSecret]) {
    const deleted = await secrets.delete(ref);
    if (!deleted.ok) {
      logger?.error('could not drop the credentials of a store in hackathon demo mode', {
        secretRef: account.secretRef,
        reason: deleted.error,
      });
      return err('internal-error');
    }
  }
  return ok(undefined);
}
