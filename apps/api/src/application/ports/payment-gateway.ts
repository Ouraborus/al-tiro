import type { CheckoutId, Money, PaymentRequestId, Result, StoreId } from '@al-tiro/domain';

/**
 * Port: a payment provider that issues CoDi Payment Requests ("Mensajes de Cobro") and reports
 * their outcome. Implemented by `PeyCodiGateway` (real) and `FakePaymentGateway` (in-memory).
 *
 * Contract (verified for every adapter by `apps/api/test/contracts/payment-gateway.contract.ts`):
 * - Adapters validate input before calling the provider and answer `invalid-request` when it
 *   breaks the limits below.
 * - `createRequest` may reuse the answer it remembers for an `idempotencyKey`, which makes a retry
 *   inside one process reuse the same request. That memory is an optimization, never a guarantee
 *   across instances: the provider may not support an idempotency header at all, and a second
 *   process starts with an empty cache. What protects the money path is deterministic keys plus
 *   the checkout invariants (#174): `CreateCheckout` derives the key from the checkout id and the
 *   one-active-checkout-per-session rule means a second instance cannot create a second checkout
 *   (therefore a second request) for one session.
 * - `parseWebhook` authenticates the payload first; anything unsigned or tampered is
 *   `invalid-signature`. Each event has a stable `eventId` so callers can de-duplicate.
 * - An event carries our `checkoutId` when the provider echoes it back, and the provider's
 *   request id when it sends one. At least one must be present: pey's push webhook carries
 *   no request id at all, only the charge metadata we sent.
 * - An event carries `accountId`, the provider account (pey: `apiKeyId`) it was delivered for,
 *   when the provider sends one. It is read only after the signature is verified.
 * - `getStatus` is the source of truth used by reconciliation when a webhook is late. It answers
 *   from `PaymentStatusQuery`, which is built from the **persisted checkout** (request id, checkout
 *   id, amount and channel), so an adapter must never rely on process memory to answer it: a
 *   restart or a second instance must be able to poll every request the checkout still stores.
 *   Adapters also only accept an outcome they can prove belongs to that request (see
 *   `PaymentStatusQuery`), because a provider listing may mix the account's other sales.
 * - Network failures map to `provider-unavailable` or `timeout`; they never throw.
 */
export interface PaymentGateway {
  /**
   * `true` for the deployment's simulated provider (the fake bank) and absent for a real
   * provider. It is how the money path keeps the two families apart (#397): a checkout created
   * simulated settles only through the simulated provider, and a real provider's webhook never
   * settles it. Adapters do not need to declare it; only the simulated one must.
   */
  readonly simulated?: boolean;
  createRequest(input: CreatePaymentRequest): Promise<Result<PaymentRequestCreated, CreateRequestError>>;
  parseWebhook(webhook: RawWebhook): Result<PaymentWebhookEvent, WebhookError>;
  getStatus(query: PaymentStatusQuery): Promise<Result<PaymentStatusSnapshot, StatusError>>;
}

/**
 * Everything an adapter needs to ask the provider about a request that may have been created by
 * another process, before a restart, or by another instance: it comes from the persisted checkout,
 * never from adapter memory.
 *
 * An adapter may only answer `paid` for an outcome it can tie to this query — the provider's
 * request id or our `checkoutId` echoed back in the charge metadata. A provider listing that also
 * carries the account's other sales (pey's `GET /transaction/api-key`) must never be matched by
 * absence of an identifier: treating a missing `payableId` as "ours" settles one shopper's
 * checkout with another shopper's payment (#290).
 */
export interface PaymentStatusQuery {
  readonly paymentRequestId: PaymentRequestId;
  readonly checkoutId: CheckoutId;
  /** The checkout amount, so an adapter can answer `pending` without knowing the request. */
  readonly amount: Money;
  readonly channel: 'push' | 'link' | 'qr';
}

/** How the shopper receives the request. `push` goes straight to their banking app. */
export type PaymentChannel =
  { readonly kind: 'push'; readonly phone: string } | { readonly kind: 'qr' } | { readonly kind: 'link' };

export interface CreatePaymentRequest {
  readonly storeId: StoreId;
  readonly checkoutId: CheckoutId;
  /** Must be greater than zero. */
  readonly amount: Money;
  /** Shown in the shopper's banking app. 1–40 characters. */
  readonly concept: string;
  /** For `push`, a 10-digit Mexican mobile number. */
  readonly channel: PaymentChannel;
  /** Between 60 and 3600 seconds. */
  readonly expiresInSeconds: number;
  /**
   * Deterministic key for retries of this request. `CreateCheckout` passes the checkout id, so a
   * repeated call for the same checkout is recognisable without process state; an adapter may keep
   * the answer it returned for a key as a latency optimization.
   */
  readonly idempotencyKey: string;
}

export interface PaymentRequestCreated {
  readonly id: PaymentRequestId;
  readonly expiresAt: Date;
  readonly channel: PaymentChannel['kind'];
  /** Present for `qr`: the payload to render as a QR code. */
  readonly qrPayload: string | null;
  /** Present for `link`: URL that opens the shopper's banking app. */
  readonly link: string | null;
}

/**
 * Expected failures of a create:
 * - `invalid-request`: the input breaks the provider's limits (our bug or bad data).
 * - `provider-rejected`: the provider refused a well-formed request (e.g. a validation error).
 * - `key-rejected`: the provider did not accept the API key (401/403: revoked, rotated or wrong).
 *   The caller must stop charging through it, not retry.
 * - `provider-unavailable` / `timeout`: transient; reconciliation or a retry may settle it.
 */
export type CreateRequestError =
  'invalid-request' | 'provider-rejected' | 'key-rejected' | 'provider-unavailable' | 'timeout';

/** Webhook exactly as received over HTTP. The body must be the raw, unparsed string. */
export interface RawWebhook {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: string;
}

/**
 * Which stored webhook secret authenticated a delivery. A rotation (#109, ADR-0010) keeps the
 * retired secret for an overlap window; a delivery accepted with it is authentic but belongs to
 * the *previous* provider key, so routing may accept the account id it claims. Adapters that keep
 * a single secret always report `current` (the field is optional for adapters of other providers).
 */
export type WebhookSecretMatch = 'current' | 'previous';

export type PaymentWebhookEvent =
  | {
      readonly type: 'paid';
      readonly eventId: string;
      /** Our checkout, when the provider echoes the charge metadata back (pey does). */
      readonly checkoutId: CheckoutId | null;
      /** The provider's request id, when the event carries one. */
      readonly paymentRequestId: PaymentRequestId | null;
      /** The provider account the event belongs to (pey's `apiKeyId`), when sent. */
      readonly accountId: string | null;
      readonly amount: Money;
      /** SPEI tracking key or provider reference, when available. */
      readonly reference: string | null;
      readonly occurredAt: Date;
      /** `previous` when the retired webhook secret verified this delivery (rotation overlap). */
      readonly verifiedWith?: WebhookSecretMatch;
    }
  | {
      readonly type: 'expired' | 'failed';
      readonly eventId: string;
      readonly checkoutId: CheckoutId | null;
      readonly paymentRequestId: PaymentRequestId | null;
      readonly accountId: string | null;
      readonly reason: string | null;
      readonly occurredAt: Date;
      /** `previous` when the retired webhook secret verified this delivery (rotation overlap). */
      readonly verifiedWith?: WebhookSecretMatch;
    };

export type WebhookError = 'invalid-signature' | 'malformed-payload' | 'unsupported-event';

export interface PaymentStatusSnapshot {
  readonly paymentRequestId: PaymentRequestId;
  readonly status: 'pending' | 'paid' | 'expired' | 'failed';
  readonly amount: Money;
  readonly reference: string | null;
  readonly paidAt: Date | null;
}

export type StatusError = 'not-found' | 'provider-unavailable' | 'timeout';

/** Shared input rules, so every adapter rejects the same requests (part of the contract). */
export const PAYMENT_REQUEST_LIMITS = {
  conceptMaxLength: 40,
  minExpiresInSeconds: 60,
  maxExpiresInSeconds: 3600,
  mobilePhonePattern: /^\d{10}$/,
} as const;

export function isValidPaymentRequest(input: CreatePaymentRequest): boolean {
  const concept = input.concept.trim();
  return (
    !input.amount.isZero() &&
    concept.length > 0 &&
    concept.length <= PAYMENT_REQUEST_LIMITS.conceptMaxLength &&
    Number.isInteger(input.expiresInSeconds) &&
    input.expiresInSeconds >= PAYMENT_REQUEST_LIMITS.minExpiresInSeconds &&
    input.expiresInSeconds <= PAYMENT_REQUEST_LIMITS.maxExpiresInSeconds &&
    input.idempotencyKey.length > 0 &&
    (input.channel.kind !== 'push' || PAYMENT_REQUEST_LIMITS.mobilePhonePattern.test(input.channel.phone))
  );
}
