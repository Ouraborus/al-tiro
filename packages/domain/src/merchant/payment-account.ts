import { err, ok, type Result } from '../shared/result.js';

/** Payment providers a store can connect. pey is the only CoDi provider wired today. */
export type PaymentProvider = 'pey';

/**
 * State of the merchant's CoDi payment account at pey (`GET /bank-account/{id}` → `codiStatus`).
 * `null` on the account when it has not been read yet.
 */
export type CodiStatus = 'PENDING' | 'PROCESSING' | 'ACTIVE' | 'ERROR';

export const CODI_STATUSES: readonly CodiStatus[] = ['PENDING', 'PROCESSING', 'ACTIVE', 'ERROR'];

/**
 * The merchant's own account at the payment provider, as Al Tiro references it.
 *
 * It holds **identifiers only**. The API key and the webhook signing secret never live here:
 * they belong to the secret store under `secretRef`, so a store snapshot can be logged, cached or
 * returned without leaking credentials.
 */
export interface PaymentAccount {
  readonly provider: PaymentProvider;
  /**
   * The provider's id for the merchant's API key (pey sends it as `apiKeyId` on every webhook).
   * Unique across the platform: it is how a webhook finds its store. `null` while unknown (the
   * key can charge, but its webhooks are routed by URL only).
   */
  readonly apiKeyId: string | null;
  /** Explicit destination account, when the merchant chose one; `null` uses the key's default. */
  readonly bankAccountId: string | null;
  /**
   * Prefix under which the secret store keeps this account's credentials
   * (`<secretRef>/api-key`, `<secretRef>/webhook-secret`). Not a secret itself.
   */
  readonly secretRef: string;
  /** The webhook URL we handed the merchant, for support (detects a pasted wrong path). */
  readonly webhookUrl: string | null;
  readonly codiStatus: CodiStatus | null;
  readonly connectedAt: Date;
}

export type PaymentAccountError = 'invalid-account-id' | 'invalid-secret-ref' | 'invalid-webhook-url';

/** Provider ids are ULIDs or short tokens; anything else is a typo or an injection attempt. */
const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** Same alphabet as the secret store's refs, leaving room for the `/api-key` suffixes. */
const SECRET_REF_PREFIX_PATTERN = /^[A-Za-z0-9._:/-]{1,160}$/;

export function isValidPaymentAccountId(value: string): boolean {
  return ACCOUNT_ID_PATTERN.test(value);
}

/** Where the account's credentials live in the secret store. */
export function paymentAccountSecretRefs(account: Pick<PaymentAccount, 'secretRef'>): {
  readonly apiKey: string;
  readonly webhookSecret: string;
} {
  return { apiKey: `${account.secretRef}/api-key`, webhookSecret: `${account.secretRef}/webhook-secret` };
}

export function paymentAccount(props: {
  readonly provider: PaymentProvider;
  readonly apiKeyId: string | null;
  readonly secretRef: string;
  readonly bankAccountId?: string | null;
  readonly webhookUrl?: string | null;
  readonly codiStatus?: CodiStatus | null;
  readonly connectedAt: Date;
}): Result<PaymentAccount, PaymentAccountError> {
  const apiKeyId = props.apiKeyId?.trim() || null;
  const bankAccountId = props.bankAccountId?.trim() || null;
  const webhookUrl = props.webhookUrl?.trim() || null;
  if (apiKeyId !== null && !isValidPaymentAccountId(apiKeyId)) return err('invalid-account-id');
  if (bankAccountId !== null && !isValidPaymentAccountId(bankAccountId)) return err('invalid-account-id');
  if (!SECRET_REF_PREFIX_PATTERN.test(props.secretRef)) return err('invalid-secret-ref');
  // The webhook URL is what we hand the merchant for their pey key (support copy, displayed by
  // the console): pey requires a public HTTPS URL, while a local/dev deployment is served over
  // HTTP and must still be able to show the URL it would receive.
  if (webhookUrl !== null && !/^https?:\/\/\S+$/.test(webhookUrl)) return err('invalid-webhook-url');
  return ok({
    provider: props.provider,
    apiKeyId,
    bankAccountId,
    secretRef: props.secretRef,
    webhookUrl,
    codiStatus: props.codiStatus ?? null,
    connectedAt: props.connectedAt,
  });
}
