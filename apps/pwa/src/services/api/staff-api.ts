import {
  AuditSummaryDto,
  ENDPOINTS,
  ErrorDto,
  MERCHANT_CSRF_HEADER,
  MERCHANT_CSRF_HEADER_VALUE,
  RecentDifferencesDto,
  StaffReceiptDto,
  StaffStoresDto,
  VerificationDto,
  type AuditOutcomeDto,
  type Endpoint,
} from '@al-tiro/contracts';
import { fillPath } from './fill-path';
import { failure, responseMeta, success, type ApiResult } from './shopper-api';

/**
 * Port: the staff side of the Al Tiro API. Separate from `ShopperApi` because it is only wired
 * for the reviewer screens and because the shopper flow must never depend on staff code.
 *
 * There is exactly one credential: the account session from the unified login (ADR-0020). In the
 * browser that is the HttpOnly cookie, which travels with `credentials: 'same-origin'`; API
 * clients send the same account bearer token the login returned. No staff token exists.
 */
export interface StaffApi {
  /**
   * The stores of the signed-in reviewer (#336). This is a cookie call: the unified session proves
   * the role, and the response names the stores the staff screens may show.
   */
  me(): Promise<ApiResult<StaffStoresDto>>;
  /**
   * Asks the server whether a scanned receipt QR is genuine and paid. `scanId` (#298) is the
   * client-generated id of one physical scan: a retry after a lost response reuses it so the
   * server answers the same verdict instead of `already-verified`.
   */
  verifyReceipt(qrToken: string, scanId: string): Promise<ApiResult<VerificationDto>>;
  /** Records what the quick check found; returns the store's recent numbers. */
  recordCheck(receiptId: string, outcome: AuditOutcomeDto): Promise<ApiResult<AuditSummaryDto>>;
  /**
   * Checks performed recently at one of the account's stores (#85). `storeId` is the store the
   * staff member chose (#339); omitted means the account's only store.
   */
  getAuditSummary(storeId?: string): Promise<ApiResult<AuditSummaryDto>>;
  /**
   * The store's last differences, newest first (#85): receipt id, amount and time only, no
   * shopper data. `storeId` scopes the list to the store the staff member chose (#339) and
   * `limit` defaults to the contract's 20 on the server.
   */
  getRecentDifferences(storeId?: string, limit?: number): Promise<ApiResult<RecentDifferencesDto>>;
  /** The basket lines behind one difference, so the panel opens the same receipt the check saw. */
  getReceipt(receiptId: string, storeId?: string): Promise<ApiResult<StaffReceiptDto>>;
}

export interface HttpStaffApiOptions {
  /** Origin of the API. Empty string: same origin as the PWA. */
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const TIMEOUT_MS = 15_000;

/** `?storeId=…&limit=…`, leaving out what the caller did not send. */
function queryString(params: Readonly<Record<string, string | number | undefined>>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded === '' ? '' : `?${encoded}`;
}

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

  me(): Promise<ApiResult<StaffStoresDto>> {
    return this.send(ENDPOINTS.staffMe, StaffStoresDto);
  }

  async verifyReceipt(qrToken: string, scanId: string): Promise<ApiResult<VerificationDto>> {
    const init: RequestInit = {
      method: ENDPOINTS.verifyReceipt.method,
      headers: this.headers(true),
      credentials: 'same-origin',
      body: JSON.stringify({ qrToken, scanId }),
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

  async recordCheck(receiptId: string, outcome: AuditOutcomeDto): Promise<ApiResult<AuditSummaryDto>> {
    return this.send(ENDPOINTS.recordAuditCheck, AuditSummaryDto, { receiptId, outcome });
  }

  async getAuditSummary(storeId?: string): Promise<ApiResult<AuditSummaryDto>> {
    return this.send(ENDPOINTS.getAuditSummary, AuditSummaryDto, undefined, queryString({ storeId }));
  }

  async getRecentDifferences(storeId?: string, limit?: number): Promise<ApiResult<RecentDifferencesDto>> {
    return this.send(
      ENDPOINTS.getRecentDifferences,
      RecentDifferencesDto,
      undefined,
      queryString({ storeId, limit }),
    );
  }

  async getReceipt(receiptId: string, storeId?: string): Promise<ApiResult<StaffReceiptDto>> {
    return this.send(ENDPOINTS.getStaffReceipt, StaffReceiptDto, undefined, queryString({ storeId }), {
      receiptId,
    });
  }

  /**
   * Every staff call rides the account session cookie; the CSRF header makes a cookie-
   * authenticated mutation impossible to forge cross-site (ADR-0011, ADR-0020).
   */
  private headers(hasBody: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      [MERCHANT_CSRF_HEADER]: MERCHANT_CSRF_HEADER_VALUE,
    };
    if (hasBody) headers['content-type'] = 'application/json';
    return headers;
  }

  /**
   * A staff call with the account cookie. `body` is omitted for GETs, `search` carries the query
   * string (already encoded) and `pathParams` fills the path template.
   */
  private async send<T>(
    endpoint: Endpoint,
    schema: ContractSchema<T>,
    body?: unknown,
    search = '',
    pathParams: Readonly<Record<string, string>> = {},
  ): Promise<ApiResult<T>> {
    const init: RequestInit = {
      method: endpoint.method,
      headers: this.headers(body !== undefined),
      // The reviewer has no staff token: the account session cookie travels with the request.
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
