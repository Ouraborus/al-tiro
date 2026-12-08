import {
  AuditSummaryDto,
  ENDPOINTS,
  ErrorDto,
  MERCHANT_CSRF_HEADER,
  MERCHANT_CSRF_HEADER_VALUE,
  RecentDifferencesDto,
  StaffReceiptDto,
  StaffSessionDto,
  StaffStoreDto,
  VerificationDto,
  type AuditOutcomeDto,
  type Endpoint,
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
  /**
   * The store of the signed-in reviewer. With a reviewer account this is a cookie call: the
   * unified session proves the role, and the response names the store for the staff home.
   */
  me(): Promise<ApiResult<StaffStoreDto>>;
  /** Asks the server whether a scanned receipt QR is genuine and paid. */
  verifyReceipt(token: string | null, qrToken: string): Promise<ApiResult<VerificationDto>>;
  /** Records what the quick check found; returns the store's recent numbers. */
  recordCheck(
    token: string | null,
    receiptId: string,
    outcome: AuditOutcomeDto,
  ): Promise<ApiResult<AuditSummaryDto>>;
  /** Checks performed recently at the store, for the staff panel. */
  getAuditSummary(token: string | null): Promise<ApiResult<AuditSummaryDto>>;
  /**
   * The store's last differences, newest first (#85): receipt id, amount and time only, no
   * shopper data. `limit` defaults to the contract's 20 on the server.
   */
  getRecentDifferences(token: string | null, limit?: number): Promise<ApiResult<RecentDifferencesDto>>;
  /** The basket lines behind one difference, so the panel opens the same receipt the check saw. */
  getReceipt(token: string | null, receiptId: string): Promise<ApiResult<StaffReceiptDto>>;
}

export interface HttpStaffApiOptions {
  /** Origin of the API. Empty string: same origin as the PWA. */
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const TIMEOUT_MS = 15_000;

/**
 * The part of a zod schema this client needs. It is structural on purpose: the PWA depends on
 * `@al-tiro/contracts`, not on zod, so the client never imports the validator library directly.
 */
interface ContractSchema<T> {
  readonly safeParse: (
    input: unknown,
  ) => { readonly success: true; readonly data: T } | { readonly success: false };
}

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

  me(): Promise<ApiResult<StaffStoreDto>> {
    return this.send(ENDPOINTS.staffMe, null, StaffStoreDto);
  }

  async verifyReceipt(token: string | null, qrToken: string): Promise<ApiResult<VerificationDto>> {
    const init: RequestInit = {
      method: ENDPOINTS.verifyReceipt.method,
      headers: this.headers(token, true),
      credentials: 'same-origin',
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
    token: string | null,
    receiptId: string,
    outcome: AuditOutcomeDto,
  ): Promise<ApiResult<AuditSummaryDto>> {
    return this.send(ENDPOINTS.recordAuditCheck, token, AuditSummaryDto, { receiptId, outcome });
  }

  async getAuditSummary(token: string | null): Promise<ApiResult<AuditSummaryDto>> {
    return this.send(ENDPOINTS.getAuditSummary, token, AuditSummaryDto);
  }

  async getRecentDifferences(token: string | null, limit?: number): Promise<ApiResult<RecentDifferencesDto>> {
    const search = limit === undefined ? '' : `?limit=${encodeURIComponent(String(limit))}`;
    return this.send(ENDPOINTS.getRecentDifferences, token, RecentDifferencesDto, undefined, search);
  }

  async getReceipt(token: string | null, receiptId: string): Promise<ApiResult<StaffReceiptDto>> {
    return this.send(ENDPOINTS.getStaffReceipt, token, StaffReceiptDto, undefined, '', { receiptId });
  }

  /** Bearer when the session has a legacy staff token; cookie (plus CSRF) when it does not. */
  private headers(token: string | null, hasBody: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      [MERCHANT_CSRF_HEADER]: MERCHANT_CSRF_HEADER_VALUE,
    };
    if (hasBody) headers['content-type'] = 'application/json';
    if (token !== null && token.length > 0) headers['authorization'] = `Bearer ${token}`;
    return headers;
  }

  /**
   * A staff call with the bearer token (or the account cookie when it is `null`). `body` is
   * omitted for GETs, `search` carries the query string (already encoded) and `pathParams` fills
   * the path template.
   */
  private async send<T>(
    endpoint: Endpoint,
    token: string | null,
    schema: ContractSchema<T>,
    body?: unknown,
    search = '',
    pathParams: Readonly<Record<string, string>> = {},
  ): Promise<ApiResult<T>> {
    const init: RequestInit = {
      method: endpoint.method,
      headers: this.headers(token, body !== undefined),
      // A reviewer has no staff token: the account session cookie travels with the request. The
      // CSRF header makes a cookie-authenticated mutation impossible to forge cross-site.
      credentials: 'same-origin',
    };
    if (body !== undefined) init.body = JSON.stringify(body);
    if (typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchFn(
        `${this.options.baseUrl}${fillPath(endpoint.path, pathParams)}${search}`,
        init,
      );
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
