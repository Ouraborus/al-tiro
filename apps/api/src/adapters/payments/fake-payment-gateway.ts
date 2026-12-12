import {
  Money,
  err,
  ok,
  checkoutId,
  paymentRequestId,
  type CheckoutId,
  type Clock,
  type IdGenerator,
  type PaymentRequestId,
  type Result,
} from '@al-tiro/domain';
import {
  isValidPaymentRequest,
  type CreatePaymentRequest,
  type CreateRequestError,
  type PaymentGateway,
  type PaymentRequestCreated,
  type PaymentStatusQuery,
  type PaymentStatusSnapshot,
  type PaymentWebhookEvent,
  type RawWebhook,
  type StatusError,
  type WebhookError,
} from '../../application/ports/payment-gateway.js';
import { header, signHmacSha256, verifyHmacSha256 } from './webhook-signature.js';

export const FAKE_SIGNATURE_HEADER = 'x-fake-signature';

export interface FakePaymentGatewayOptions {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly webhookSecret: string;
  /**
   * The simulated merchant account (pey's `apiKeyId`) stamped on every webhook, so tests can
   * route deliveries by account. `null` (default) sends none, like the demo bank.
   */
  readonly accountId?: string | null;
}

/** What the simulated shopper/bank does with a payment request. */
export type FakeOutcome =
  | { readonly type: 'paid'; readonly reference?: string | null }
  | { readonly type: 'expired' }
  | { readonly type: 'failed'; readonly reason?: string };

/**
 * Why the simulated bank refused to settle. A typed result instead of a thrown error: the dev
 * routes answer a 4xx from it (a restart leaves checkouts the bank's memory never saw, and a
 * payment already settled with another outcome is final at the bank), not the 500 an exception
 * produced (#295).
 */
export type FakeSettleError =
  /** No request with this id is or was pending in this process: created before a restart. */
  | 'unknown-request'
  /** The request already settled with another outcome; a payment is final at the bank. */
  | 'already-settled';

interface FakeRequest {
  readonly id: PaymentRequestId;
  readonly input: CreatePaymentRequest;
  readonly created: PaymentRequestCreated;
  status: PaymentStatusSnapshot['status'];
  reference: string | null;
  paidAt: Date | null;
  settlement: RawWebhook | null;
}

const EVENT_TYPES = {
  paid: 'payment_request.paid',
  expired: 'payment_request.expired',
  failed: 'payment_request.failed',
} as const;

/**
 * In-memory stand-in for pey. A first-class adapter (AGENTS.md §2.4): it lets the whole flow
 * run without credentials and is held to the same contract as the real gateway.
 *
 * The test (or the demo) plays the provider's role with `settle()`, which returns the signed
 * webhook pey would send, and `failNextCreate()` to script provider errors.
 */
export class FakePaymentGateway implements PaymentGateway {
  /** The simulated provider: checkout settlement routes it to no merchant account (#397). */
  readonly simulated = true;
  private readonly requests = new Map<string, FakeRequest>();
  private readonly byIdempotencyKey = new Map<string, PaymentRequestId>();
  private scriptedCreateError: CreateRequestError | null = null;
  private eventCounter = 0;

  constructor(private readonly options: FakePaymentGatewayOptions) {}

  async createRequest(
    input: CreatePaymentRequest,
  ): Promise<Result<PaymentRequestCreated, CreateRequestError>> {
    if (!isValidPaymentRequest(input)) return err('invalid-request');

    const existingId = this.byIdempotencyKey.get(input.idempotencyKey);
    const existing = existingId ? this.requests.get(existingId) : undefined;
    if (existing) return ok(existing.created);

    if (this.scriptedCreateError) {
      const error = this.scriptedCreateError;
      this.scriptedCreateError = null;
      return err(error);
    }

    const id = paymentRequestId(`fake-pr-${this.options.ids.next()}`);
    const expiresAt = new Date(this.options.clock.now().getTime() + input.expiresInSeconds * 1000);
    const created: PaymentRequestCreated = {
      id,
      expiresAt,
      channel: input.channel.kind,
      qrPayload: input.channel.kind === 'qr' ? `FAKE-CODI|${id}|${input.amount.centavos}` : null,
      link: input.channel.kind === 'link' ? `https://fake-bank.example/codi/${id}` : null,
    };
    this.requests.set(id, {
      id,
      input,
      created,
      status: 'pending',
      reference: null,
      paidAt: null,
      settlement: null,
    });
    this.byIdempotencyKey.set(input.idempotencyKey, id);
    return ok(created);
  }

  parseWebhook(webhook: RawWebhook): Result<PaymentWebhookEvent, WebhookError> {
    if (
      !verifyHmacSha256(
        this.options.webhookSecret,
        webhook.body,
        header(webhook.headers, FAKE_SIGNATURE_HEADER),
      )
    ) {
      return err('invalid-signature');
    }

    let payload: unknown;
    try {
      payload = JSON.parse(webhook.body);
    } catch {
      return err('malformed-payload');
    }
    return toEvent(payload);
  }

  async getStatus(query: PaymentStatusQuery): Promise<Result<PaymentStatusSnapshot, StatusError>> {
    const request = this.requests.get(query.paymentRequestId);
    if (!request) return err('not-found');
    return ok({
      paymentRequestId: request.id,
      status: request.status,
      amount: request.input.amount,
      reference: request.reference,
      paidAt: request.paidAt,
    });
  }

  // ---- Provider-side simulation (tests and demo mode) ----

  /** Makes the next `createRequest` fail with `error` (once). */
  failNextCreate(error: CreateRequestError): void {
    this.scriptedCreateError = error;
  }

  /**
   * Resolves a pending request and returns the signed webhook the provider would send.
   * Calling it again with the same outcome returns the same webhook (a duplicate delivery);
   * an unknown request or a different outcome answers a typed error (#295).
   */
  settle(id: PaymentRequestId, outcome: FakeOutcome): Result<RawWebhook, FakeSettleError> {
    const request = this.requests.get(id);
    if (!request) return err('unknown-request');
    if (request.settlement) {
      return request.status === outcome.type ? ok(request.settlement) : err('already-settled');
    }

    const now = this.options.clock.now();
    this.eventCounter += 1;
    request.status = outcome.type;
    if (outcome.type === 'paid') {
      request.reference =
        outcome.reference === undefined ? `FAKE-SPEI-${this.eventCounter}` : outcome.reference;
      request.paidAt = now;
    }

    const body = JSON.stringify({
      id: `fake-evt-${this.eventCounter}`,
      type: EVENT_TYPES[outcome.type],
      data: {
        payment_request_id: id,
        checkout_id: request.input.checkoutId,
        amount_centavos: request.input.amount.centavos,
        reference: request.reference,
        reason: outcome.type === 'failed' ? (outcome.reason ?? 'rejected-by-bank') : null,
        occurred_at: now.toISOString(),
        ...(this.options.accountId ? { account_id: this.options.accountId } : {}),
      },
    });
    request.settlement = { headers: { [FAKE_SIGNATURE_HEADER]: this.sign(body) }, body };
    return ok(request.settlement);
  }

  /** Signs an arbitrary body with the fake provider's secret (to test malformed payloads). */
  sign(body: string): string {
    return signHmacSha256(this.options.webhookSecret, body);
  }
}

function toEvent(payload: unknown): Result<PaymentWebhookEvent, WebhookError> {
  if (!isRecord(payload) || !isRecord(payload['data'])) return err('malformed-payload');
  const { id: eventId, type } = payload;
  const data = payload['data'];
  const requestId = data['payment_request_id'];
  const occurredAt = new Date(String(data['occurred_at']));
  if (typeof eventId !== 'string' || typeof type !== 'string' || typeof requestId !== 'string') {
    return err('malformed-payload');
  }
  if (Number.isNaN(occurredAt.getTime())) return err('malformed-payload');

  let requestIdValue: PaymentRequestId;
  try {
    requestIdValue = paymentRequestId(requestId);
  } catch {
    return err('malformed-payload');
  }

  const rawCheckoutId = data['checkout_id'];
  let checkoutIdValue: CheckoutId | null = null;
  if (typeof rawCheckoutId === 'string') {
    try {
      checkoutIdValue = checkoutId(rawCheckoutId);
    } catch {
      return err('malformed-payload');
    }
  }

  const accountId = data['account_id'];
  if (accountId !== undefined && typeof accountId !== 'string') return err('malformed-payload');

  const base = {
    eventId,
    checkoutId: checkoutIdValue,
    paymentRequestId: requestIdValue,
    accountId: accountId ?? null,
    occurredAt,
  };
  switch (type) {
    case EVENT_TYPES.paid: {
      const amount = Money.fromCentavos(Number(data['amount_centavos']));
      if (!amount.ok) return err('malformed-payload');
      const reference = data['reference'];
      return ok({
        ...base,
        type: 'paid',
        amount: amount.value,
        reference: typeof reference === 'string' ? reference : null,
      });
    }
    case EVENT_TYPES.expired:
    case EVENT_TYPES.failed: {
      const reason = data['reason'];
      return ok({
        ...base,
        type: type === EVENT_TYPES.expired ? 'expired' : 'failed',
        reason: typeof reason === 'string' ? reason : null,
      });
    }
    default:
      return err('unsupported-event');
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
