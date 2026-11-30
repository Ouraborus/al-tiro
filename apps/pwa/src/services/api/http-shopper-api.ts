import { CartDto, ENDPOINTS, ErrorDto, SessionDto, type Endpoint } from '@al-tiro/contracts';
import type * as z from 'zod/mini';
import { failure, success, type ApiResult, type ShopperApi } from './shopper-api';

export interface HttpShopperApiOptions {
  /** Origin of the API, e.g. `https://api.altiro.mx`. Empty string: same origin as the PWA. */
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
  /** Give up after this long and report `network-unavailable`. */
  readonly timeoutMs?: number;
}

type Params = Readonly<Record<string, string>>;

/**
 * Adapter: the real API over HTTPS. Paths and schemas come from `ENDPOINTS`, the same registry
 * the server routes are built from, and every response is validated at runtime.
 */
export class HttpShopperApi implements ShopperApi {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: HttpShopperApiOptions) {
    this.fetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  startSession(storeCode: string) {
    return this.call(ENDPOINTS.startSession, {}, SessionDto, { storeCode });
  }

  getCart(sessionId: string) {
    return this.call(ENDPOINTS.getCart, { sessionId }, CartDto);
  }

  scanItem(sessionId: string, barcode: string) {
    return this.call(ENDPOINTS.scanItem, { sessionId }, CartDto, { barcode });
  }

  updateQuantity(sessionId: string, lineKey: string, quantity: number) {
    return this.call(ENDPOINTS.updateQuantity, { sessionId, lineKey }, CartDto, { quantity });
  }

  removeItem(sessionId: string, lineKey: string) {
    return this.call(ENDPOINTS.removeItem, { sessionId, lineKey }, CartDto);
  }

  private async call<S extends z.ZodMiniType>(
    endpoint: Endpoint,
    params: Params,
    schema: S,
    body?: unknown,
  ): Promise<ApiResult<z.infer<S>>> {
    const init: RequestInit = { method: endpoint.method, headers: { accept: 'application/json' } };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers = { ...init.headers, 'content-type': 'application/json' };
    }
    if (typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(this.timeoutMs);
    // Changes still reach the server if the shopper reloads or closes the app right after a tap.
    if (endpoint.method !== 'GET') init.keepalive = true;

    let response: Response;
    try {
      response = await this.fetchFn(`${this.options.baseUrl}${fillPath(endpoint.path, params)}`, init);
    } catch {
      return failure('network-unavailable', 0);
    }

    const json = await response.json().catch(() => undefined);
    if (response.ok) {
      const parsed = schema.safeParse(json);
      return parsed.success
        ? success(parsed.data as z.infer<S>, response.status)
        : failure('invalid-response', response.status);
    }
    const error = ErrorDto.safeParse(json);
    return failure(error.success ? error.data.error.code : 'invalid-response', response.status);
  }
}

/** `/v1/sessions/{sessionId}/cart` + `{ sessionId: 'a b' }` → `/v1/sessions/a%20b/cart` */
export function fillPath(path: string, params: Params): string {
  return path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`Missing path parameter "${name}" for ${path}`);
    return encodeURIComponent(value);
  });
}
