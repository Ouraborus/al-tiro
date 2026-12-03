import {
  AuditSummaryDto,
  ENDPOINTS,
  ErrorDto,
  StaffSessionDto,
  VerificationDto,
  type AuditOutcomeDto,
} from '@al-tiro/contracts';
import { fillPath } from './fill-path';
import { failure, responseMeta, success, type ApiResult } from './shopper-api';

/**
 * Port: the staff side of the Al Tiro API. Separate from `ShopperApi` because it carries a
 * different credential (a staff token, never the shopper's session) and because the shopper flow
 * must never depend on staff code.
 */
export interface StaffApi {
  /** Store code + counter PIN → the bearer token the staff endpoints accept. */
  signIn(storeCode: string, pin: string): Promise<ApiResult<StaffSessionDto>>;
  /** Asks the server whether a scanned receipt QR is genuine and paid. */
  verifyReceipt(token: string, qrToken: string): Promise<ApiResult<VerificationDto>>;
  /** Records what the quick check found; returns the store's recent numbers. */
  recordCheck(
    token: string,
    receiptId: string,
    outcome: AuditOutcomeDto,
  ): Promise<ApiResult<AuditSummaryDto>>;
  /** Checks performed recently at the store, for the staff panel. */
  getAuditSummary(token: string): Promise<ApiResult<AuditSummaryDto>>;
}

export interface HttpStaffApiOptions {
  /** Origin of the API. Empty string: same origin as the PWA. */
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const TIMEOUT_MS = 15_000;

/** Adapter: the real API over HTTPS, validated against the shared contract. */
export class HttpStaffApi implements StaffApi {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: HttpStaffApiOptions) {
    this.fetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  }

  async signIn(storeCode: string, pin: string): Promise<ApiResult<StaffSessionDto>> {
    const init: RequestInit = {
      method: ENDPOINTS.staffSignIn.method,
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ storeCode, pin }),
    };
    if (typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchFn(
        `${this.options.baseUrl}${fillPath(ENDPOINTS.staffSignIn.path, {})}`,
        init,
      );
    } catch {
      return failure('network-unavailable', 0);
    }

    const meta = responseMeta(response);
    const json = await response.json().catch(() => undefined);
    if (response.ok) {
      const parsed = StaffSessionDto.safeParse(json);
      return parsed.success
        ? success(parsed.data, response.status)
        : failure('invalid-response', response.status, meta);
    }
    const error = ErrorDto.safeParse(json);
    return failure(error.success ? error.data.error.code : 'invalid-response', response.status, meta);
  }

  async verifyReceipt(token: string, qrToken: string): Promise<ApiResult<VerificationDto>> {
    const init: RequestInit = {
      method: ENDPOINTS.verifyReceipt.method,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ qrToken }),
    };
    if (typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchFn(
        `${this.options.baseUrl}${fillPath(ENDPOINTS.verifyReceipt.path, {})}`,
        init,
      );
    } catch {
      return failure('network-unavailable', 0);
    }

    const meta = responseMeta(response);
    const json = await response.json().catch(() => undefined);
    if (response.ok) {
      const parsed = VerificationDto.safeParse(json);
      return parsed.success
        ? success(parsed.data, response.status)
        : failure('invalid-response', response.status, meta);
    }
    const error = ErrorDto.safeParse(json);
    return failure(error.success ? error.data.error.code : 'invalid-response', response.status, meta);
  }

  async recordCheck(
    token: string,
    receiptId: string,
    outcome: AuditOutcomeDto,
  ): Promise<ApiResult<AuditSummaryDto>> {
    return this.send(ENDPOINTS.recordAuditCheck, token, { receiptId, outcome }, AuditSummaryDto);
  }

  async getAuditSummary(token: string): Promise<ApiResult<AuditSummaryDto>> {
    return this.send(ENDPOINTS.getAuditSummary, token, undefined, AuditSummaryDto);
  }

  /** A staff call with the bearer token; `body` is omitted for GETs. */
  private async send(
    endpoint: (typeof ENDPOINTS)['getAuditSummary'] | (typeof ENDPOINTS)['recordAuditCheck'],
    token: string,
    body: unknown,
    schema: typeof AuditSummaryDto,
  ): Promise<ApiResult<AuditSummaryDto>> {
    const init: RequestInit = {
      method: endpoint.method,
      headers: { accept: 'application/json', authorization: `Bearer ${token}` },
    };
    if (body !== undefined) {
      init.headers = { ...init.headers, 'content-type': 'application/json' };
      init.body = JSON.stringify(body);
    }
    if (typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchFn(`${this.options.baseUrl}${fillPath(endpoint.path, {})}`, init);
    } catch {
      return failure('network-unavailable', 0);
    }

    const meta = responseMeta(response);
    const json = await response.json().catch(() => undefined);
    if (response.ok) {
      const parsed = schema.safeParse(json);
      return parsed.success
        ? success(parsed.data, response.status)
        : failure('invalid-response', response.status, meta);
    }
    const error = ErrorDto.safeParse(json);
    return failure(error.success ? error.data.error.code : 'invalid-response', response.status, meta);
  }
}
