import {
  ENDPOINTS,
  ErrorDto,
  MerchantDto,
  MerchantSessionDto,
  MerchantStoresResponse,
  PaymentAccountDto,
  StoreMetricsDto,
  StoreProfileDto,
  type Endpoint,
} from '@al-tiro/contracts';
import type {
  ConnectPaymentAccountRequest,
  MerchantSignInRequest,
  MerchantSignUpRequest,
  RotatePaymentAccountRequest,
} from '@al-tiro/contracts';
import type * as z from 'zod/mini';
import { fillPath } from './fill-path';
import { failure, success, type ApiResult } from './shopper-api';

export interface CreateStoreInput {
  readonly name: string;
  readonly branch?: string;
  /** Entry code of a store whose catalog is copied into the new one. */
  readonly copyCatalogFrom?: string;
}

export type SignUpInput = MerchantSignUpRequest;
export type SignInInput = MerchantSignInRequest;
export type ConnectPaymentAccountInput = ConnectPaymentAccountRequest;
export type RotatePaymentAccountInput = RotatePaymentAccountRequest;

/** The window the dashboard asks for: a merchant store and two UTC instants, `[from, to)`. */
export interface MetricsWindowInput {
  readonly storeId: string;
  readonly from: string;
  readonly to: string;
}

/**
 * Port: the merchant side of the Al Tiro API. Separate from the shopper and staff ports because
 * it carries a third credential (the merchant's opaque session) and it is the only one that
 * creates tenants.
 *
 * Every merchant call takes the bearer token explicitly: the session's lifecycle lives in
 * `MerchantSessionStore` and the screens decide what a rejected token means, so the adapter stays
 * stateless and the same test suite proves every adapter interchangeable.
 */
export interface MerchantApi {
  /** Creates the account and opens its first session. */
  signUp(input: SignUpInput): Promise<ApiResult<MerchantSessionDto>>;
  signIn(input: SignInInput): Promise<ApiResult<MerchantSessionDto>>;
  /** The signed-in merchant (catches a session the server revoked before its local expiry). */
  me(token: string): Promise<ApiResult<MerchantDto>>;
  /**
   * Every store the session owns, oldest first, with the payment-account summary `/alta` and
   * `/panel` need. The server scopes it to the token: another merchant's stores are never in it.
   * The list is not a cache — screens resolve the store each visit instead of trusting the device.
   */
  listStores(token: string): Promise<ApiResult<MerchantStoresResponse>>;
  createStore(token: string, input: CreateStoreInput): Promise<ApiResult<StoreProfileDto>>;
  getPaymentAccount(token: string, storeId: string): Promise<ApiResult<PaymentAccountDto>>;
  connectPaymentAccount(
    token: string,
    storeId: string,
    input: ConnectPaymentAccountInput,
  ): Promise<ApiResult<PaymentAccountDto>>;
  /**
   * Replaces the key and webhook secret of an already connected store. Charging switches to the
   * new key immediately; the retired webhook secret keeps verifying deliveries for the overlap
   * window, and `previousWebhookSecretExpiresAt` says when it stops.
   */
  rotatePaymentAccount(
    token: string,
    storeId: string,
    input: RotatePaymentAccountInput,
  ): Promise<ApiResult<PaymentAccountDto>>;
  refreshPaymentAccount(token: string, storeId: string): Promise<ApiResult<PaymentAccountDto>>;
  /** Offboarding: deletes the store's pey credentials and returns it to the simulated provider. */
  disconnectPaymentAccount(token: string, storeId: string): Promise<ApiResult<PaymentAccountDto>>;
  /** Sales, peak hours and exit-check numbers of the store in the window. */
  getMetrics(token: string, window: MetricsWindowInput): Promise<ApiResult<StoreMetricsDto>>;
}

export interface HttpMerchantApiOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const TIMEOUT_MS = 15_000;

type Params = Readonly<Record<string, string>>;

/** Adapter: the real API over HTTPS, validated against the shared contract. */
export class HttpMerchantApi implements MerchantApi {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: HttpMerchantApiOptions) {
    this.fetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  }

  signUp(input: SignUpInput) {
    return this.send(ENDPOINTS.merchantSignUp, MerchantSessionDto, { body: input });
  }

  signIn(input: SignInInput) {
    return this.send(ENDPOINTS.merchantSignIn, MerchantSessionDto, { body: input });
  }

  me(token: string) {
    return this.send(ENDPOINTS.merchantMe, MerchantDto, { token });
  }

  listStores(token: string) {
    return this.send(ENDPOINTS.merchantStores, MerchantStoresResponse, { token });
  }

  createStore(token: string, input: CreateStoreInput) {
    return this.send(ENDPOINTS.createStore, StoreProfileDto, {
      token,
      body: {
        name: input.name,
        ...(input.branch ? { branch: input.branch } : {}),
        ...(input.copyCatalogFrom ? { copyCatalogFrom: input.copyCatalogFrom } : {}),
      },
    });
  }

  getPaymentAccount(token: string, storeId: string) {
    return this.send(ENDPOINTS.getPaymentAccount, PaymentAccountDto, {
      token,
      params: { storeId },
    });
  }

  connectPaymentAccount(token: string, storeId: string, input: ConnectPaymentAccountInput) {
    return this.send(ENDPOINTS.connectPaymentAccount, PaymentAccountDto, {
      token,
      params: { storeId },
      body: input,
    });
  }

  rotatePaymentAccount(token: string, storeId: string, input: RotatePaymentAccountInput) {
    return this.send(ENDPOINTS.rotatePaymentAccount, PaymentAccountDto, {
      token,
      params: { storeId },
      body: input,
    });
  }

  refreshPaymentAccount(token: string, storeId: string) {
    return this.send(ENDPOINTS.refreshPaymentAccount, PaymentAccountDto, {
      token,
      params: { storeId },
    });
  }

  disconnectPaymentAccount(token: string, storeId: string) {
    return this.send(ENDPOINTS.disconnectPaymentAccount, PaymentAccountDto, {
      token,
      params: { storeId },
    });
  }

  getMetrics(token: string, window: MetricsWindowInput) {
    return this.send(ENDPOINTS.getMerchantMetrics, StoreMetricsDto, {
      token,
      query: { storeId: window.storeId, from: window.from, to: window.to },
    });
  }

  private async send<S extends z.ZodMiniType>(
    endpoint: Endpoint,
    schema: S,
    options: {
      readonly token?: string;
      readonly params?: Params;
      readonly query?: Params;
      readonly body?: unknown;
    } = {},
  ): Promise<ApiResult<z.infer<S>>> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (options.token !== undefined) headers['authorization'] = `Bearer ${options.token}`;
    const init: RequestInit = { method: endpoint.method, headers };
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    if (typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(this.timeoutMs);

    const path = fillPath(endpoint.path, options.params ?? {});
    const search = options.query === undefined ? '' : `?${new URLSearchParams(options.query).toString()}`;

    let response: Response;
    try {
      response = await this.fetchFn(`${this.options.baseUrl}${path}${search}`, init);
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
