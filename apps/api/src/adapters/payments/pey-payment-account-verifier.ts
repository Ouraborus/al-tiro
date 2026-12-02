import { CODI_STATUSES, err, ok, type CodiStatus, type Result } from '@al-tiro/domain';
import type { Logger } from '../../application/ports/logger.js';
import type {
  PaymentAccountVerifier,
  PaymentAccountVerifierError,
} from '../../application/ports/payment-account-verifier.js';

export interface PeyPaymentAccountVerifierOptions {
  /** `https://api.pey.mx` (pey has no test environment yet). */
  readonly baseUrl: string;
  readonly logger?: Logger;
  readonly timeoutMs?: number;
  /** Injectable for tests; defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 10_000;

type ProbeError = PaymentAccountVerifierError;

/**
 * pey's account read API, behind the `PaymentAccountVerifier` port.
 *
 * pey authenticates every call with the merchant's own Bearer key, so the key check is a real
 * request rather than a format check:
 * - `GET /transaction/api-key` proves the key is accepted (the endpoint lists the key's
 *   transactions).
 * - `GET /bank-account/{id}` returns the registered CoDi account and its `codiStatus`.
 *
 * The key never appears in a log line or an error message; the API key is only ever sent as the
 * `Authorization` header.
 */
export class PeyPaymentAccountVerifier implements PaymentAccountVerifier {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: PeyPaymentAccountVerifierOptions) {
    this.fetchImpl = options.fetch ?? fetch;
  }

  async verifyApiKey(apiKey: string): Promise<Result<void, PaymentAccountVerifierError>> {
    const response = await this.get('/transaction/api-key', apiKey, 'invalid-key');
    if (!response.ok) return err(response.error);
    return ok(undefined);
  }

  async readCodiStatus(
    apiKey: string,
    bankAccountId: string,
  ): Promise<Result<CodiStatus | null, PaymentAccountVerifierError>> {
    const response = await this.get(
      `/bank-account/${encodeURIComponent(bankAccountId)}`,
      apiKey,
      'invalid-account',
    );
    if (!response.ok) return err(response.error);

    const codiStatus = codiStatusOf(response.value);
    if (codiStatus === 'malformed') {
      this.options.logger?.warn('pey answered a bank account without a usable codiStatus', {
        path: '/bank-account',
      });
      return err('provider-unavailable');
    }
    return ok(codiStatus);
  }

  private async get(
    path: string,
    apiKey: string,
    notFound: 'invalid-key' | 'invalid-account',
  ): Promise<Result<unknown, ProbeError>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(`${this.options.baseUrl}${path}`, {
        headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
        signal: controller.signal,
      });
      const text = await response.text();
      if (response.ok) {
        try {
          return ok(text ? JSON.parse(text) : null);
        } catch {
          return err('provider-unavailable');
        }
      }
      this.logProviderError(path, response.status, text);
      if (response.status === 401 || response.status === 403) return err('invalid-key');
      if (response.status === 404) return err(notFound);
      // 429 and 5xx are transient; anything else is an unexpected answer from the provider.
      return err('provider-unavailable');
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'AbortError';
      this.options.logger?.warn('pey verification request failed', {
        path,
        error: timedOut ? 'timeout' : 'network',
      });
      return err('provider-unavailable');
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
    this.options.logger?.warn('pey verification failed', { path, status, type, requestId });
  }
}

/** `codiStatus` may be absent (not registered yet) or one of the four known states. */
function codiStatusOf(payload: unknown): CodiStatus | null | 'malformed' {
  if (!isRecord(payload) || !('codiStatus' in payload)) return null;
  const raw = payload['codiStatus'];
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string' && (CODI_STATUSES as readonly string[]).includes(raw)) {
    return raw as CodiStatus;
  }
  return 'malformed';
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
