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
  /**
   * When the current webhook secret was installed by a rotation (#109, ADR-0010). `null` for the
   * secret of the first connection: an account that was never rotated. Audit trail only, never a
   * credential; older snapshots restore it as `null`.
   */
  readonly webhookSecretRotatedAt: Date | null;
  /**
   * When the retired webhook secret was retired, or `null` when there is none (never rotated, or
   * the scheduled cleanup already dropped it). The retired secret keeps authenticating deliveries
   * for `WEBHOOK_SECRET_OVERLAP_MS` after this instant, so a charge created before the rotation
   * still settles; after it the delivery is `invalid-signature` and the cleanup deletes the ref.
   */
  readonly previousWebhookSecretRetiredAt: Date | null;
}

/**
 * How long a retired webhook secret keeps authenticating deliveries after a rotation (ADR-0010).
 * One 24 h window is the working assumption (pey's retry schedule is still an open question, see
 * `docs/integrations/pey.md`), and a second rotation inside the window replaces the previous slot:
 * the screen always shows the deadline of the secret currently retired.
 */
export const WEBHOOK_SECRET_OVERLAP_MS = 24 * 60 * 60 * 1_000;

export type PaymentAccountError =
  | 'invalid-account-id'
  | 'invalid-secret-ref'
  | 'invalid-webhook-url'
  | 'invalid-suspension'
  | 'invalid-rotation';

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
  /**
   * The retired `whsec_…`, kept only while the overlap window is open. `paymentAccountSecretRefs`
   * names it even when there is none: the ref is where a rotation copies the current secret
   * *before* overwriting it, and where the cleanup deletes it afterwards.
   */
  readonly previousWebhookSecret: string;
} {
  return {
    apiKey: `${account.secretRef}/api-key`,
    webhookSecret: `${account.secretRef}/webhook-secret`,
    previousWebhookSecret: `${account.secretRef}/webhook-secret.previous`,
  };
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
  /** Set by a rotation (#109); absent on the first connection and on old snapshots. */
  readonly webhookSecretRotatedAt?: Date | null;
  /** When the retired webhook secret was retired; absent/null when there is none. */
  readonly previousWebhookSecretRetiredAt?: Date | null;
}): Result<PaymentAccount, PaymentAccountError> {
  const apiKeyId = props.apiKeyId?.trim() || null;
  const bankAccountId = props.bankAccountId?.trim() || null;
  const webhookUrl = props.webhookUrl?.trim() || null;
  const suspendedAt = props.suspendedAt ?? null;
  const suspensionReason = props.suspensionReason ?? null;
  const webhookSecretRotatedAt = props.webhookSecretRotatedAt ?? null;
  const previousWebhookSecretRetiredAt = props.previousWebhookSecretRetiredAt ?? null;
  if (apiKeyId !== null && !isValidPaymentAccountId(apiKeyId)) return err('invalid-account-id');
  if (bankAccountId !== null && !isValidPaymentAccountId(bankAccountId)) return err('invalid-account-id');
  if (!SECRET_REF_PREFIX_PATTERN.test(props.secretRef)) return err('invalid-secret-ref');
  // The webhook URL is what we hand the merchant for their pey key (support copy, displayed by
  // the console): pey requires a public HTTPS URL, while a local/dev deployment is served over
  // HTTP and must still be able to show the URL it would receive.
  if (webhookUrl !== null && !/^https?:\/\/\S+$/.test(webhookUrl)) return err('invalid-webhook-url');
  // A suspended account always says when and why; both are absent while it can charge.
  if ((suspendedAt === null) !== (suspensionReason === null)) return err('invalid-suspension');
  // A retired secret always belongs to a rotation: without one there is nothing to retire.
  if (previousWebhookSecretRetiredAt !== null && webhookSecretRotatedAt === null) {
    return err('invalid-rotation');
  }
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
    webhookSecretRotatedAt,
    previousWebhookSecretRetiredAt,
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

/**
 * The account after a `bank.account.updated` status (#303). `ERROR` suspends an unsuspended account
 * with `account-error`, but it never rewrites a suspension another cause set: a `key-rejected`
 * suspension is sticky (ADR-0009) and an `ACTIVE` afterwards would otherwise clear it. A repeated
 * `ERROR` is a no-op, not a new suspension instant. Other statuses record the reported state and
 * clear only an `account-error` suspension.
 *
 * Returns the same object when the delivery changes nothing, so the webhook can report it as a
 * duplicate instead of saving an identical account.
 */
export function withReportedCodiStatus(
  account: PaymentAccount,
  codiStatus: CodiStatus,
  now: Date,
): PaymentAccount {
  if (codiStatus === 'ERROR') {
    if (account.suspendedAt !== null) return account;
    return suspendPaymentAccount(withCodiStatus(account, codiStatus), 'account-error', now);
  }
  const updated = withCodiStatus(account, codiStatus);
  return updated.suspensionReason === 'account-error' ? resumePaymentAccount(updated) : updated;
}

/** The end of the overlap window, or `null` when there is no retired webhook secret. */
export function previousWebhookSecretExpiresAt(
  account: PaymentAccount,
  overlapMs: number = WEBHOOK_SECRET_OVERLAP_MS,
): Date | null {
  const retiredAt = account.previousWebhookSecretRetiredAt;
  return retiredAt === null ? null : new Date(retiredAt.getTime() + overlapMs);
}

/**
 * Whether `retiredAt` is inside the overlap window at `now`. Optional `overlapMs` lets the
 * adapters use the configured window; the public DTO and the cleanup job use the domain constant
 * (ADR-0010). A retirement instant in the future (clock skew) is not an open window.
 */
export function isWebhookSecretOverlapActive(
  retiredAt: Date | null,
  now: Date,
  overlapMs: number = WEBHOOK_SECRET_OVERLAP_MS,
): boolean {
  if (retiredAt === null) return false;
  const age = now.getTime() - retiredAt.getTime();
  return age >= 0 && age < overlapMs;
}

/** True while the retired webhook secret of `account` still authenticates deliveries. */
export function hasActivePreviousWebhookSecret(
  account: PaymentAccount,
  now: Date,
  overlapMs: number = WEBHOOK_SECRET_OVERLAP_MS,
): boolean {
  return isWebhookSecretOverlapActive(account.previousWebhookSecretRetiredAt, now, overlapMs);
}

/**
 * The account after a key/secret rotation: the new identifiers and CoDi status, and both rotation
 * instants set to `now` (the retired secret was retired and the new one installed at the same
 * instant). The caller copies the current webhook secret to the previous ref **before** calling
 * the secret-store writes; this helper only computes the aggregate.
 */
export function rotatePaymentAccountSecrets(
  account: PaymentAccount,
  rotation: {
    readonly apiKeyId: string | null;
    readonly bankAccountId: string | null;
    readonly codiStatus: CodiStatus | null;
    readonly now: Date;
  },
): PaymentAccount {
  return {
    ...account,
    apiKeyId: rotation.apiKeyId?.trim() || null,
    bankAccountId: rotation.bankAccountId?.trim() || null,
    codiStatus: rotation.codiStatus,
    webhookSecretRotatedAt: rotation.now,
    previousWebhookSecretRetiredAt: rotation.now,
  };
}

/**
 * Drops the retired secret's instant once the cleanup deleted its ref. Idempotent: no retired
 * secret is already clean, and the rotation audit instant (`webhookSecretRotatedAt`) is kept.
 */
export function clearPreviousWebhookSecret(account: PaymentAccount): PaymentAccount {
  if (account.previousWebhookSecretRetiredAt === null) return account;
  return { ...account, previousWebhookSecretRetiredAt: null };
}
