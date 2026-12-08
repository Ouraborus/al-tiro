import {
  Money,
  WEBHOOK_SECRET_OVERLAP_MS,
  err,
  isWebhookSecretOverlapActive,
  ok,
  checkoutId,
  paymentRequestId,
  type CheckoutId,
  type Clock,
  type IdGenerator,
  type PaymentRequestId,
  type Result,
} from '@al-tiro/domain';
import type { Logger } from '../../application/ports/logger.js';
import {
  isValidPaymentRequest,
  type CreatePaymentRequest,
  type CreateRequestError,
  type PaymentGateway,
  type PaymentRequestCreated,
  type PaymentStatusSnapshot,
  type PaymentWebhookEvent,
  type RawWebhook,
  type StatusError,
  type WebhookError,
  type WebhookSecretMatch,
} from '../../application/ports/payment-gateway.js';
import { header } from './webhook-signature.js';
import {
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  WEBHOOK_ID_HEADER,
  verifyStandardWebhook,
} from './pey/standard-webhooks.js';

/** `POST /codi/pn` rejects anything shorter than 6 minutes (pey API, 2026-10-20). */
export const PEY_PUSH_MIN_EXPIRATION_SECONDS = 360;

export interface PeyCodiGatewayOptions {
  /** `https://api.pey.mx` (production); pey has no test environment yet. */
  readonly baseUrl: string;
  readonly apiKey: string;
  /** `whsec_…` secret shown when the API key's webhook is created. */
  readonly webhookSecret: string;
  /**
   * The retired `whsec_…` of a rotation (#109, ADR-0010), accepted only while the overlap window
   * is open. `null`/absent when the account was never rotated or the cleanup dropped it. A
   * delivery signed with it is authentic and reported as `verifiedWith: 'previous'`; the current
   * secret is always tried first.
   */
  readonly previousWebhookSecret?: string | null;
  /** When the retired secret was retired; required for it to be accepted at all. */
  readonly previousWebhookSecretRetiredAt?: Date | null;
  /**
   * How long a retired secret keeps authenticating deliveries. Defaults to
   * `WEBHOOK_SECRET_OVERLAP_MS`; the composition root passes the configured value.
   */
  readonly webhookSecretOverlapMs?: number;
  /**
   * The merchant's destination account at pey, sent on every charge when set. `null` or absent:
   * the account linked to the key by default (correct while one key has one account).
   */
  readonly bankAccountId?: string | null;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger?: Logger;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly retryBaseDelayMs?: number;
  readonly webhookToleranceSeconds?: number;
  /** Injectable for tests; defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
}

const DEFAULTS = {
  timeoutMs: 10_000,
  maxRetries: 2,
  retryBaseDelayMs: 250,
  webhookToleranceSeconds: DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
} as const;

interface CreatedRequest {
  readonly created: PaymentRequestCreated;
  readonly channel: 'push' | 'qr';
  readonly amount: Money;
}

type Attempt =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: CreateRequestError; readonly retryable: boolean };

/**
 * pey's CoDi API, behind the `PaymentGateway` port.
 *
 * - `push` (`POST /codi/pn`) is the channel the PWA uses; `qr` (`POST /codi/qr`) is also
 *   supported. `link` lives on another resource and is not implemented.
 * - pey has no idempotency header: retries after a *lost* response can create a second
 *   request. The adapter remembers every answer per idempotency key and never sends the
 *   same key twice, which covers retries inside one process. This memory is a latency
 *   optimization only (#222): `PeyGatewayFactory` documents what protects the money path when a
 *   second instance or a restart has an empty cache. Reconciliation settles by the stored request
 *   id, so an orphan request expires on its own.
 * - pey's push webhook carries no request id: events are correlated through the charge
 *   metadata (`checkoutId`), never through the provider's id.
 * - `getStatus` can only be answered for requests created by this process (see
 *   `docs/integrations/pey.md`): pey has no "get request by id" for push.
 */
export class PeyCodiGateway implements PaymentGateway {
  private readonly fetchImpl: typeof fetch;
  private readonly byIdempotencyKey = new Map<string, CreatedRequest>();
  private readonly byRequestId = new Map<PaymentRequestId, CreatedRequest>();

  constructor(private readonly options: PeyCodiGatewayOptions) {
    this.fetchImpl = options.fetch ?? fetch;
  }

  async createRequest(
    input: CreatePaymentRequest,
  ): Promise<Result<PaymentRequestCreated, CreateRequestError>> {
    if (!isValidPaymentRequest(input)) return err('invalid-request');
    if (input.channel.kind === 'link') return err('invalid-request');

    const cached = this.byIdempotencyKey.get(input.idempotencyKey);
    if (cached) return ok(cached.created);

    const path = input.channel.kind === 'push' ? '/codi/pn' : '/codi/qr';
    const expiration = this.expirationSeconds(input);
    const answered = await this.post(path, this.requestBody(input, expiration));
    if (!answered.ok) return err(answered.error);

    const created = this.toCreated(input, expiration, answered.value);
    if (!created.ok) {
      this.options.logger?.warn('pey answered an unexpected payload', { path });
      return err('provider-rejected');
    }
    this.remember(input, created.value);
    return ok(created.value);
  }

  parseWebhook(webhook: RawWebhook): Result<PaymentWebhookEvent, WebhookError> {
    const now = this.options.clock.now();
    const verifiedWith = this.verifySignature(webhook, now);
    if (verifiedWith === null) return err('invalid-signature');

    let payload: unknown;
    try {
      payload = JSON.parse(webhook.body);
    } catch {
      return err('malformed-payload');
    }
    if (!isRecord(payload)) return err('malformed-payload');

    const type = payload['type'];
    if (typeof type !== 'string') return err('malformed-payload');
    if (type !== 'codi.pn.payment_received' && type !== 'codi.qr.payment_received') {
      return err('unsupported-event');
    }

    const eventId = header(webhook.headers, WEBHOOK_ID_HEADER);
    const amount = pesosFrom(payload['amount']);
    const paidAtSeconds = Number(payload['datePaid']);
    const transactionId = payload['transactionId'];
    if (!eventId || amount === null || !Number.isFinite(paidAtSeconds) || paidAtSeconds <= 0) {
      return err('malformed-payload');
    }

    const eventCheckout = this.checkoutFromMetadata(payload['metadata']);
    if (eventCheckout === 'malformed') return err('malformed-payload');

    const requestId = this.requestIdFromPayload(type, payload);
    if (requestId === 'malformed') return err('malformed-payload');

    const apiKeyId = payload['apiKeyId'];
    if (apiKeyId !== undefined && typeof apiKeyId !== 'string') return err('malformed-payload');

    if (verifiedWith === 'previous') {
      // The delivery belongs to the key retired by a rotation: log which secret matched so the
      // merchant's window is observable. The secret itself is never logged.
      this.options.logger?.info('webhook verified with the previous webhook secret', {
        verifiedWith: 'previous',
        eventId,
        apiKeyId: typeof apiKeyId === 'string' ? apiKeyId : null,
        retiredAt: this.options.previousWebhookSecretRetiredAt?.toISOString() ?? null,
      });
    }

    return ok({
      type: 'paid',
      eventId,
      checkoutId: eventCheckout,
      paymentRequestId: requestId,
      accountId: apiKeyId ?? null,
      amount,
      reference: typeof transactionId === 'string' ? transactionId : null,
      occurredAt: new Date(paidAtSeconds * 1_000),
      verifiedWith,
    });
  }

  /**
   * The secret that authenticates `webhook`: the current one first, then the retired one of a
   * rotation while its overlap window is open. `null` when neither matches, which is the only
   * answer once the window closed or when the delivery is forged.
   */
  private verifySignature(webhook: RawWebhook, now: Date): WebhookSecretMatch | null {
    const toleranceSeconds = this.options.webhookToleranceSeconds ?? DEFAULTS.webhookToleranceSeconds;
    if (this.matchesSecret(this.options.webhookSecret, webhook, now, toleranceSeconds)) return 'current';

    const previous = this.options.previousWebhookSecret ?? null;
    const retiredAt = this.options.previousWebhookSecretRetiredAt ?? null;
    const overlapMs = this.options.webhookSecretOverlapMs ?? WEBHOOK_SECRET_OVERLAP_MS;
    if (previous === null || !isWebhookSecretOverlapActive(retiredAt, now, overlapMs)) return null;
    return this.matchesSecret(previous, webhook, now, toleranceSeconds) ? 'previous' : null;
  }

  private matchesSecret(secret: string, webhook: RawWebhook, now: Date, toleranceSeconds: number): boolean {
    return verifyStandardWebhook({
      secret,
      headers: webhook.headers,
      body: webhook.body,
      now,
      toleranceSeconds,
    });
  }

  async getStatus(id: PaymentRequestId): Promise<Result<PaymentStatusSnapshot, StatusError>> {
    const known = this.byRequestId.get(id);
    // pey has no "get request by id" for push, so a request this process did not create
    // cannot be polled. Its webhook still settles it.
    if (!known) return err('not-found');

    if (known.channel === 'qr') return this.qrStatus(id, known);
    return this.pushStatus(id, known);
  }

  // ---- HTTP ----

  private expirationSeconds(input: CreatePaymentRequest): number {
    return input.channel.kind === 'push'
      ? Math.max(PEY_PUSH_MIN_EXPIRATION_SECONDS, input.expiresInSeconds)
      : input.expiresInSeconds;
  }

  private requestBody(input: CreatePaymentRequest, expiration: number): Record<string, unknown> {
    const shared = {
      // pey takes pesos as a JSON number. A two-decimal text read as a number serializes back to the
      // same text (`86.50` → `86.5`), so no float arithmetic touches the amount (ADR-0014).
      amount: Number(input.amount.toDecimal()),
      concept: input.concept.trim(),
      expiration,
      // pey only accepts primitive metadata values and echoes them back nested under
      // `externalMetadata`; sending our own nested object fails with INVALID_METADATA.
      metadata: { checkoutId: input.checkoutId, storeId: input.storeId },
      ...(this.options.bankAccountId ? { bankAccountId: this.options.bankAccountId } : {}),
    };
    return input.channel.kind === 'push' ? { ...shared, phoneNumber: input.channel.phone } : shared;
  }

  private toCreated(
    input: CreatePaymentRequest,
    expiration: number,
    payload: unknown,
  ): Result<PaymentRequestCreated, 'unexpected-payload'> {
    if (!isRecord(payload)) return err('unexpected-payload');
    const id = input.channel.kind === 'push' ? payload['codiId'] : payload['id'];
    if (typeof id !== 'string' || id.length === 0) return err('unexpected-payload');
    const qrPayload = input.channel.kind === 'qr' ? payload['qrString'] : null;
    if (input.channel.kind === 'qr' && typeof qrPayload !== 'string') {
      return err('unexpected-payload');
    }
    return ok({
      id: paymentRequestId(id),
      expiresAt: new Date(this.options.clock.now().getTime() + expiration * 1_000),
      channel: input.channel.kind,
      qrPayload: typeof qrPayload === 'string' ? qrPayload : null,
      link: null,
    });
  }

  private remember(input: CreatePaymentRequest, created: PaymentRequestCreated): void {
    const entry: CreatedRequest = {
      created,
      channel: input.channel.kind === 'push' ? 'push' : 'qr',
      amount: input.amount,
    };
    this.byIdempotencyKey.set(input.idempotencyKey, entry);
    this.byRequestId.set(created.id, entry);
  }

  private async post(path: string, body: unknown): Promise<Attempt> {
    const attempts = (this.options.maxRetries ?? DEFAULTS.maxRetries) + 1;
    let last: CreateRequestError = 'provider-unavailable';
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0) await this.pause(this.backoffMs(attempt - 1));
      const result = await this.once(path, body);
      if (result.ok) return result;
      last = result.error;
      if (!result.retryable) return result;
    }
    return { ok: false, error: last, retryable: false };
  }

  private async once(path: string, body: unknown): Promise<Attempt> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? DEFAULTS.timeoutMs);
    try {
      const response = await this.fetchImpl(`${this.options.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      if (response.ok) {
        try {
          return { ok: true, value: JSON.parse(text) };
        } catch {
          return { ok: false, error: 'provider-unavailable', retryable: false };
        }
      }
      this.logProviderError(path, response.status, text);
      // The key itself was refused (revoked, rotated, wrong): charging through it must stop, so
      // this is not retried and is distinguished from an ordinary validation rejection.
      if (response.status === 401 || response.status === 403) {
        return { ok: false, error: 'key-rejected', retryable: false };
      }
      return response.status === 429 || response.status >= 500
        ? { ok: false, error: 'provider-unavailable', retryable: true }
        : { ok: false, error: 'provider-rejected', retryable: false };
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        error: timedOut ? 'timeout' : 'provider-unavailable',
        // A create that timed out may have been accepted: retrying would duplicate it.
        retryable: !timedOut,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private logProviderError(path: string, status: number, text: string): void {
    let type: string | null = null;
    let requestId: string | null = null;
    try {
      const parsed = JSON.parse(text);
      if (isRecord(parsed) && isRecord(parsed['error'])) {
        type = typeof parsed['error']['type'] === 'string' ? parsed['error']['type'] : null;
        requestId = typeof parsed['error']['requestId'] === 'string' ? parsed['error']['requestId'] : null;
      }
    } catch {
      // Not JSON: the status is all we have. Never log the body, it may echo the request.
    }
    this.options.logger?.warn('pey request failed', { path, status, type, requestId });
  }

  private async getJson(path: string): Promise<Result<unknown, StatusError>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? DEFAULTS.timeoutMs);
    try {
      const response = await this.fetchImpl(`${this.options.baseUrl}${path}`, {
        headers: { authorization: `Bearer ${this.options.apiKey}`, accept: 'application/json' },
        signal: controller.signal,
      });
      const text = await response.text();
      if (response.status === 404) return err('not-found');
      if (!response.ok) return err('provider-unavailable');
      try {
        return ok(JSON.parse(text));
      } catch {
        return err('provider-unavailable');
      }
    } catch (error) {
      return err(error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'provider-unavailable');
    } finally {
      clearTimeout(timer);
    }
  }

  private async qrStatus(
    id: PaymentRequestId,
    known: CreatedRequest,
  ): Promise<Result<PaymentStatusSnapshot, StatusError>> {
    const response = await this.getJson(`/transaction/codi/qr/${encodeURIComponent(id)}`);
    if (!response.ok) return response;
    return ok(this.snapshotFromItems(id, known, response.value));
  }

  /** Push requests are not addressable: list the key's transactions and match `payableId`. */
  private async pushStatus(
    id: PaymentRequestId,
    known: CreatedRequest,
  ): Promise<Result<PaymentStatusSnapshot, StatusError>> {
    const response = await this.getJson('/transaction/api-key');
    if (!response.ok) return response;
    return ok(this.snapshotFromItems(id, known, response.value));
  }

  private snapshotFromItems(
    id: PaymentRequestId,
    known: CreatedRequest,
    payload: unknown,
  ): PaymentStatusSnapshot {
    const items = isRecord(payload) && Array.isArray(payload['items']) ? payload['items'] : [];
    const paid = items.find(
      (item) =>
        isRecord(item) &&
        item['status'] === 'PAID' &&
        (item['payableId'] === undefined || item['payableId'] === id),
    );
    const pending: PaymentStatusSnapshot = {
      paymentRequestId: id,
      status: 'pending',
      amount: known.amount,
      reference: null,
      paidAt: null,
    };
    if (!isRecord(paid)) return pending;

    // Absent: pey did not say, so the requested amount stands. Present but malformed (`86.505`,
    // `"86,50"`, `0`): never confirm a sale on it, and never substitute the expected amount, which
    // would hide a mismatch (#151). Stay pending; the webhook or a later check settles it.
    const reported = paid['amount'];
    const amount = reported === undefined || reported === null ? known.amount : pesosFrom(reported);
    if (amount === null) {
      this.options.logger?.warn('pey reported a paid transaction with a malformed amount', {
        paymentRequestId: id,
      });
      return pending;
    }
    const paidAt = Number(paid['datePaid']);
    return {
      paymentRequestId: id,
      status: 'paid',
      amount,
      reference: typeof paid['id'] === 'string' ? paid['id'] : null,
      paidAt: Number.isFinite(paidAt) && paidAt > 0 ? new Date(paidAt * 1_000) : null,
    };
  }

  private checkoutFromMetadata(metadata: unknown): CheckoutId | null | 'malformed' {
    if (!isRecord(metadata)) return null;
    const external = isRecord(metadata['externalMetadata']) ? metadata['externalMetadata'] : null;
    const raw = external?.['checkoutId'] ?? metadata['checkoutId'];
    if (raw === undefined || raw === null) return null;
    if (typeof raw !== 'string') return 'malformed';
    try {
      return checkoutId(raw);
    } catch {
      return 'malformed';
    }
  }

  private requestIdFromPayload(
    type: string,
    payload: Record<string, unknown>,
  ): PaymentRequestId | null | 'malformed' {
    // Only the QR webhook names the request (Banxico's IDC). Push names nothing.
    if (type !== 'codi.qr.payment_received') return null;
    const raw = payload['codiQrId'];
    if (typeof raw !== 'string' || raw.length === 0) return 'malformed';
    try {
      return paymentRequestId(raw);
    } catch {
      return 'malformed';
    }
  }

  private backoffMs(attempt: number): number {
    return (this.options.retryBaseDelayMs ?? DEFAULTS.retryBaseDelayMs) * 2 ** attempt;
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A peso amount from pey (a JSON number such as `86.5`, or a string): exact, positive, at most two
 * decimals. Anything else (`86.505`, `1e21`, `"86,50"`, `0`) is `null`: never rounded into a
 * plausible amount (ADR-0014).
 */
function pesosFrom(value: unknown): Money | null {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== 'string') return null;
  const parsed = Money.parseDecimal(text);
  return parsed.ok && !parsed.value.isZero() ? parsed.value : null;
}
