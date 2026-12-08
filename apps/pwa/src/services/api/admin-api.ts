import {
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

/**
 * Port: the read-only admin side of the API (ADR-0020). It carries the unified account session
 * (the HttpOnly cookie, sent by `fetch` on this same-origin API), never a token in JS. A rejected
 * session answers `401` and the screen sends the admin back to `/entrar`.
 */
export interface AdminApi {
  overview(window?: AdminOverviewWindow): Promise<ApiResult<AdminOverviewDto>>;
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
    const headers: Record<string, string> = {
      accept: 'application/json',
      // Harmless on a GET and required if a future admin call mutates with the cookie.
      [MERCHANT_CSRF_HEADER]: MERCHANT_CSRF_HEADER_VALUE,
    };
    const init: RequestInit = {
      method: ENDPOINTS.adminOverview.method,
      headers,
      credentials: 'same-origin',
    };
    if (typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(this.timeoutMs);

    const search = new URLSearchParams();
    if (window.from !== undefined) search.set('from', window.from);
    if (window.to !== undefined) search.set('to', window.to);
    const base = this.options.baseUrl.replace(/\/+$/, '');
    const query = search.toString();
    const url = `${base}${ENDPOINTS.adminOverview.path}${query.length > 0 ? `?${query}` : ''}`;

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
    const parsed = AdminOverviewDto.safeParse(payload);
    return parsed.success
      ? success(parsed.data, response.status)
      : failure('invalid-response', response.status, meta);
  }
}
