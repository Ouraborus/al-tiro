import { ENDPOINTS, ErrorDto, StoreProfileDto } from '@al-tiro/contracts';
import { fillPath } from './fill-path';
import { failure, success, type ApiResult } from './shopper-api';

export interface CreateStoreInput {
  readonly name: string;
  readonly branch?: string;
  /** Entry code of a store whose catalog is copied into the new one. */
  readonly copyCatalogFrom?: string;
}

/**
 * Port: merchant onboarding. Separate from the shopper and staff ports because it is the only
 * one that creates tenants, and it will need its own credential once merchant accounts exist.
 */
export interface MerchantApi {
  createStore(input: CreateStoreInput): Promise<ApiResult<StoreProfileDto>>;
}

export interface HttpMerchantApiOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const TIMEOUT_MS = 15_000;

/** Adapter: the real API over HTTPS, validated against the shared contract. */
export class HttpMerchantApi implements MerchantApi {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: HttpMerchantApiOptions) {
    this.fetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  }

  async createStore(input: CreateStoreInput): Promise<ApiResult<StoreProfileDto>> {
    const init: RequestInit = {
      method: ENDPOINTS.createStore.method,
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({
        name: input.name,
        ...(input.branch ? { branch: input.branch } : {}),
        ...(input.copyCatalogFrom ? { copyCatalogFrom: input.copyCatalogFrom } : {}),
      }),
    };
    if (typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchFn(
        `${this.options.baseUrl}${fillPath(ENDPOINTS.createStore.path, {})}`,
        init,
      );
    } catch {
      return failure('network-unavailable', 0);
    }

    const json = await response.json().catch(() => undefined);
    if (response.ok) {
      const parsed = StoreProfileDto.safeParse(json);
      return parsed.success
        ? success(parsed.data, response.status)
        : failure('invalid-response', response.status);
    }
    const error = ErrorDto.safeParse(json);
    return failure(error.success ? error.data.error.code : 'invalid-response', response.status);
  }
}
