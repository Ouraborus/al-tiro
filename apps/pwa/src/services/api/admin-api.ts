import {
  AdminAccountsDto,
  ArchivedStoreDto,
  AdminOverviewDto,
  ENDPOINTS,
  ErrorDto,
  MERCHANT_CSRF_HEADER,
  MERCHANT_CSRF_HEADER_VALUE,
} from '@al-tiro/contracts';
import { failure, responseMeta, success, type ApiResult } from './shopper-api';

/** The window the admin panel asks for; both omitted means the API's last 30 days. */
export interface AdminOverviewWindow {
  readonly from?: string;
  readonly to?: string;
}

/** The minimal parser both admin responses share (a zod/mini schema is one). */
interface ResponseParser<T> {
  safeParse(payload: unknown): { readonly success: true; readonly data: T } | { readonly success: false };
}

/**
 * Port: the read-only admin side of the API (ADR-0020). It carries the unified account session
 * (the HttpOnly cookie, sent by `fetch` on this same-origin API), never a token in JS. A rejected
 * session answers `401` and the screen sends the admin back to `/entrar`.
 */
export interface AdminApi {
  overview(window?: AdminOverviewWindow): Promise<ApiResult<AdminOverviewDto>>;
  /**
   * The read-only account directory (#344): sellers with their stores and reviewers with their
   * employer and assigned stores. No page lists buyers (their count comes with it).
   */
  accounts(): Promise<ApiResult<AdminAccountsDto>>;
  /**
   * The admin's one write (#385): archives any store for support, with a required reason (3 to
   * 200 characters). Idempotent: archiving again answers the first record.
   */
  archiveStore(storeId: string, reason: string): Promise<ApiResult<ArchivedStoreDto>>;
}

export interface HttpAdminApiOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const TIMEOUT_MS = 15_000;

/** Adapter: the real API over HTTPS, validated against the shared contract. */
export class HttpAdminApi implements AdminApi {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: HttpAdminApiOptions) {
    this.fetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  }

  async overview(window: AdminOverviewWindow = {}): Promise<ApiResult<AdminOverviewDto>> {
    const search = new URLSearchParams();
    if (window.from !== undefined) search.set('from', window.from);
    if (window.to !== undefined) search.set('to', window.to);
    const query = search.toString();
    const url = `${this.base}${ENDPOINTS.adminOverview.path}${query.length > 0 ? `?${query}` : ''}`;
    return this.get(url, AdminOverviewDto);
  }

  async accounts(): Promise<ApiResult<AdminAccountsDto>> {
    return this.get(`${this.base}${ENDPOINTS.adminAccounts.path}`, AdminAccountsDto);
  }

  async archiveStore(storeId: string, reason: string): Promise<ApiResult<ArchivedStoreDto>> {
    const path = ENDPOINTS.adminArchiveStore.path.replace('{storeId}', encodeURIComponent(storeId));
    return this.request(`${this.base}${path}`, ArchivedStoreDto, 'POST', { reason });
  }

  private get base(): string {
    return this.options.baseUrl.replace(/\/+$/, '');
  }

  /** One admin GET: the cookie carries the session, the contract validates the answer. */
  private get<T>(url: string, schema: ResponseParser<T>): Promise<ApiResult<T>> {
    return this.request(url, schema, 'GET');
  }

  /** One admin call. The CSRF header is what lets a cookie-authenticated POST through. */
  private async request<T>(
    url: string,
    schema: ResponseParser<T>,
    method: 'GET' | 'POST',
    body?: unknown,
  ): Promise<ApiResult<T>> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      [MERCHANT_CSRF_HEADER]: MERCHANT_CSRF_HEADER_VALUE,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const init: RequestInit = {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers,
      credentials: 'same-origin',
    };
    if (typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchFn(url, init);
    } catch {
      return failure('network-unavailable', 0);
    }

    const meta = responseMeta(response);
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return failure('invalid-response', response.status, meta);
    }
    if (!response.ok) {
      const error = ErrorDto.safeParse(payload);
      return error.success
        ? failure(error.data.error.code, response.status, meta)
        : failure('invalid-response', response.status, meta);
    }
    const parsed = schema.safeParse(payload);
    return parsed.success
      ? success(parsed.data, response.status)
      : failure('invalid-response', response.status, meta);
  }
}
