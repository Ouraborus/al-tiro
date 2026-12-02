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
 * Why a connected account cannot charge any more. A suspended account blocks new charges until
 * the cause is fixed, without forgetting the merchant's credentials (reconnecting or a refresh
 * is what brings the store back).
 * - `key-rejected`: pey rejected the API key (revoked, rotated or wrong).
 * - `account-error`: pey/Banxico reported the CoDi account in `ERROR`.
 * - `merchant`: the merchant paused charges; reserved for an explicit merchant action.
 */
export type SuspensionReason = 'key-rejected' | 'account-error' | 'merchant';

export const SUSPENSION_REASONS: readonly SuspensionReason[] = ['key-rejected', 'account-error', 'merchant'];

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
  /**
   * When the account stopped being able to charge, and why. Both are `null` while it can charge,
   * so a checkpoint saved before suspension existed restores unchanged. The flag does not invent
   * a payment mode: every path that suspends while charging was possible also saves the store as
   * `demo`, and no charge is attempted while the flag is set (`CreateCheckout`).
   */
  readonly suspendedAt: Date | null;
  readonly suspensionReason: SuspensionReason | null;
}

export type PaymentAccountError =
  'invalid-account-id' | 'invalid-secret-ref' | 'invalid-webhook-url' | 'invalid-suspension';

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
  /** When the account is suspended; must come with a reason. */
  readonly suspendedAt?: Date | null;
  readonly suspensionReason?: SuspensionReason | null;
}): Result<PaymentAccount, PaymentAccountError> {
  const apiKeyId = props.apiKeyId?.trim() || null;
  const bankAccountId = props.bankAccountId?.trim() || null;
  const webhookUrl = props.webhookUrl?.trim() || null;
  const suspendedAt = props.suspendedAt ?? null;
  const suspensionReason = props.suspensionReason ?? null;
  if (apiKeyId !== null && !isValidPaymentAccountId(apiKeyId)) return err('invalid-account-id');
  if (bankAccountId !== null && !isValidPaymentAccountId(bankAccountId)) return err('invalid-account-id');
  if (!SECRET_REF_PREFIX_PATTERN.test(props.secretRef)) return err('invalid-secret-ref');
  // The webhook URL is what we hand the merchant for their pey key (support copy, displayed by
  // the console): pey requires a public HTTPS URL, while a local/dev deployment is served over
  // HTTP and must still be able to show the URL it would receive.
  if (webhookUrl !== null && !/^https?:\/\/\S+$/.test(webhookUrl)) return err('invalid-webhook-url');
  // A suspended account always says when and why; both are absent while it can charge.
  if ((suspendedAt === null) !== (suspensionReason === null)) return err('invalid-suspension');
  return ok({
    provider: props.provider,
    apiKeyId,
    bankAccountId,
    secretRef: props.secretRef,
    webhookUrl,
    codiStatus: props.codiStatus ?? null,
    connectedAt: props.connectedAt,
    suspendedAt,
    suspensionReason,
  });
}

/** True when the account can create new charges (it exists and is not suspended). */
export function isSuspended(account: PaymentAccount | null): boolean {
  return account !== null && account.suspendedAt !== null;
}

/** The account with pey's latest `codiStatus` (`bank.account.updated` or a refresh). */
export function withCodiStatus(account: PaymentAccount, codiStatus: CodiStatus): PaymentAccount {
  return { ...account, codiStatus };
}

/**
 * The account with the provider's `bankAccountId`. Used when the merchant connected a key without
 * naming the account and every verified webhook for that key turns out to carry it.
 */
export function withBankAccountId(account: PaymentAccount, bankAccountId: string): PaymentAccount {
  return { ...account, bankAccountId };
}

/** Blocks new charges until the cause is fixed. Credentials are kept: reconnecting is explicit. */
export function suspendPaymentAccount(
  account: PaymentAccount,
  reason: SuspensionReason,
  now: Date,
): PaymentAccount {
  return { ...account, suspendedAt: now, suspensionReason: reason };
}

/** Clears a suspension; the payment mode is unchanged (refresh/connect decide whether to go live). */
export function resumePaymentAccount(account: PaymentAccount): PaymentAccount {
  if (account.suspendedAt === null) return account;
  return { ...account, suspendedAt: null, suspensionReason: null };
}
