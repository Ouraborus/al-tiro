import { err, ok, type Result } from '../shared/result.js';

/** Payment providers a store can connect. pey is the only CoDi provider wired today. */
export type PaymentProvider = 'pey';

/**
 * The merchant's own account at the payment provider, as Al Tiro references it.
 *
 * It holds **identifiers only**. The API key and the webhook signing secret never live here:
 * they belong to the secret store, so a store snapshot can be logged, cached or returned
 * without leaking credentials.
 */
export interface PaymentAccount {
  readonly provider: PaymentProvider;
  /**
   * The provider's id for the merchant's API key (pey sends it as `apiKeyId` on every webhook).
   * Unique across the platform: it is how a webhook finds its store.
   */
  readonly apiKeyId: string;
  /** Explicit destination account, when the merchant chose one; `null` uses the key's default. */
  readonly bankAccountId: string | null;
  readonly connectedAt: Date;
}

export type PaymentAccountError = 'invalid-account-id';

/** Provider ids are ULIDs or short tokens; anything else is a typo or an injection attempt. */
const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidPaymentAccountId(value: string): boolean {
  return ACCOUNT_ID_PATTERN.test(value);
}

export function paymentAccount(props: {
  readonly provider: PaymentProvider;
  readonly apiKeyId: string;
  readonly bankAccountId?: string | null;
  readonly connectedAt: Date;
}): Result<PaymentAccount, PaymentAccountError> {
  const apiKeyId = props.apiKeyId.trim();
  const bankAccountId = props.bankAccountId?.trim() || null;
  if (!isValidPaymentAccountId(apiKeyId)) return err('invalid-account-id');
  if (bankAccountId !== null && !isValidPaymentAccountId(bankAccountId)) return err('invalid-account-id');
  return ok({ provider: props.provider, apiKeyId, bankAccountId, connectedAt: props.connectedAt });
}
