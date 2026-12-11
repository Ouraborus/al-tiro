import {
  ArchivedStoreDto,
  ENDPOINTS,
  ErrorDto,
  MERCHANT_CSRF_HEADER,
  MERCHANT_CSRF_HEADER_VALUE,
  MerchantDto,
  MerchantProductDto,
  MerchantProductListDto,
  MerchantSessionDto,
  MerchantSignedOutResponse,
  MerchantStaffResponse,
  MerchantStaffReviewerDto,
  MerchantStoreDto,
  MerchantStoresResponse,
  PaymentAccountDto,
  StoreMetricsDto,
  StoreProfileDto,
  type Endpoint,
} from '@al-tiro/contracts';
import type {
  AssignReviewerStoresRequest,
  ConnectPaymentAccountRequest,
  CreateReviewerRequest,
  GoogleSignInRequest,
  MerchantSignInRequest,
  MerchantSignUpRequest,
  RotatePaymentAccountRequest,
  SaveProductByBarcodeRequest,
} from '@al-tiro/contracts';
import type * as z from 'zod/mini';
import { fillPath } from './fill-path';
import { failure, responseMeta, success, type ApiErrorCode, type ApiResult } from './shopper-api';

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
 * it carries a third credential (the merchant's session) and it is the only one that creates
 * tenants.
 *
 * No method takes the credential: the browser authenticates with the API's HttpOnly session
 * cookie, which `fetch` sends automatically on this same-origin API. The adapter therefore holds
 * no state, and the screens decide what a rejected session means (ADR-0011).
 */
export interface MerchantApi {
  /** Creates the account and opens its first session (the API sets the session cookie). */
  signUp(input: SignUpInput): Promise<ApiResult<MerchantSessionDto>>;
  /** Signs in with email and password (the API sets the session cookie). */
  signIn(input: SignInInput): Promise<ApiResult<MerchantSessionDto>>;
  /**
   * Signs in with the Google ID token the browser got from Google Identity Services and opens the
   * normal session cookie (#117, ADR-0012). The API verifies the token, creates a passwordless
   * merchant on first use or links an existing account with the same verified email. The token is
   * passed straight through: the PWA never reads or trusts its claims.
   */
  signInWithGoogle(idToken: string, role?: 'buyer' | 'seller'): Promise<ApiResult<MerchantSessionDto>>;
  /** Revokes the server session and clears the cookie. Idempotent: succeeds without one. */
  signOut(): Promise<ApiResult<MerchantSignedOutResponse>>;
  /** The signed-in merchant (catches a session the server revoked before its local expiry). */
  me(): Promise<ApiResult<MerchantDto>>;
  /**
   * Every store the session owns, oldest first, with the payment-account summary `/alta` and
   * `/panel` need. The server scopes it to the session: another merchant's stores are never in it.
   * The list is not a cache — screens resolve the store each visit instead of trusting the device.
   */
  listStores(): Promise<ApiResult<MerchantStoresResponse>>;
  createStore(input: CreateStoreInput): Promise<ApiResult<StoreProfileDto>>;
  getPaymentAccount(storeId: string): Promise<ApiResult<PaymentAccountDto>>;
  connectPaymentAccount(
    storeId: string,
    input: ConnectPaymentAccountInput,
  ): Promise<ApiResult<PaymentAccountDto>>;
  /**
   * Replaces the key and webhook secret of an already connected store. Charging switches to the
   * new key immediately; the retired webhook secret keeps verifying deliveries for the overlap
   * window, and `previousWebhookSecretExpiresAt` says when it stops.
   */
  rotatePaymentAccount(
    storeId: string,
    input: RotatePaymentAccountInput,
  ): Promise<ApiResult<PaymentAccountDto>>;
  refreshPaymentAccount(storeId: string): Promise<ApiResult<PaymentAccountDto>>;
  /** Offboarding: deletes the store's pey credentials and returns it to the simulated provider. */
  disconnectPaymentAccount(storeId: string): Promise<ApiResult<PaymentAccountDto>>;
  /** Renames a store the session owns; the entry code never changes (#385). */
  renameStore(
    storeId: string,
    input: { name: string; branch: string | null },
  ): Promise<ApiResult<MerchantStoreDto>>;
  /**
   * Archives a store the session owns (#385): out of every list, its QR opens nothing, its pey
   * credentials are deleted; receipts stay verifiable. Idempotent.
   */
  archiveStore(storeId: string, reason: string | null): Promise<ApiResult<ArchivedStoreDto>>;
  /** Sales, peak hours and exit-check numbers of the store in the window. */
  getMetrics(window: MetricsWindowInput): Promise<ApiResult<StoreMetricsDto>>;
  /** The store's products with their tax data (the catalog screen's full list, #334). */
  listProducts(storeId: string): Promise<ApiResult<MerchantProductListDto>>;
  /**
   * The store's product for one scanned barcode (#333): `product-not-found` when the seller has
   * not loaded it yet, `invalid-barcode` when no retail code is encoded in it.
   */
  getProductByBarcode(storeId: string, barcode: string): Promise<ApiResult<MerchantProductDto>>;
  /**
   * Loads the product for a barcode or reprices the one already loaded: `priceCentavos` is integer
   * centavos, never a float. `status` is 201 for a created product and 200 for an updated one.
   */
  saveProductByBarcode(
    storeId: string,
    barcode: string,
    input: SaveProductByBarcodeRequest,
  ): Promise<ApiResult<MerchantProductDto>>;
  /**
   * Removes the store's product for a barcode (#386). Soft delete: past sales keep resolving and
   * loading the same barcode again reactivates the product.
   */
  removeProductByBarcode(storeId: string, barcode: string): Promise<ApiResult<{ readonly removed: true }>>;
  /**
   * The seller's active reviewers (#338), oldest first, with the stores they may verify in and
   * how many exit checks they recorded in the audit window.
   */
  listStaff(): Promise<ApiResult<MerchantStaffResponse>>;
  /**
   * Creates a reviewer account for one or more of the seller's stores (#338). The temporary
   * password travels once and is never returned: the screen shows it once, in the form.
   */
  createStaff(input: CreateReviewerRequest): Promise<ApiResult<MerchantStaffReviewerDto>>;
  /**
   * Replaces the reviewer's store assignments *in this seller's stores* (#338). Assignments the
   * reviewer has with another seller are left untouched, so the response is the new list.
   */
  assignStaffStores(
    reviewerId: string,
    storeIds: readonly string[],
  ): Promise<ApiResult<MerchantStaffReviewerDto>>;
  /** Removes the reviewer: its sessions end and its assignment is cleared (#338). */
  removeStaff(reviewerId: string): Promise<ApiResult<{ readonly removed: true }>>;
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

  signInWithGoogle(idToken: string, role: 'buyer' | 'seller' = 'seller') {
    // Same endpoint contract as every merchant call: POST JSON, cookie + CSRF header in `send`.
    const body: GoogleSignInRequest = { idToken, role };
    return this.send(ENDPOINTS.merchantGoogleSignIn, MerchantSessionDto, { body });
  }

  signOut() {
    return this.send(ENDPOINTS.merchantSignOut, MerchantSignedOutResponse);
  }

  me() {
    return this.send(ENDPOINTS.merchantMe, MerchantDto);
  }

  listStores() {
    return this.send(ENDPOINTS.merchantStores, MerchantStoresResponse);
  }

  createStore(input: CreateStoreInput) {
    return this.send(ENDPOINTS.createStore, StoreProfileDto, {
      body: {
        name: input.name,
        ...(input.branch ? { branch: input.branch } : {}),
        ...(input.copyCatalogFrom ? { copyCatalogFrom: input.copyCatalogFrom } : {}),
      },
    });
  }

  getPaymentAccount(storeId: string) {
    return this.send(ENDPOINTS.getPaymentAccount, PaymentAccountDto, {
      params: { storeId },
    });
  }

  connectPaymentAccount(storeId: string, input: ConnectPaymentAccountInput) {
    return this.send(ENDPOINTS.connectPaymentAccount, PaymentAccountDto, {
      params: { storeId },
      body: input,
    });
  }

  rotatePaymentAccount(storeId: string, input: RotatePaymentAccountInput) {
    return this.send(ENDPOINTS.rotatePaymentAccount, PaymentAccountDto, {
      params: { storeId },
      body: input,
    });
  }

  refreshPaymentAccount(storeId: string) {
    return this.send(ENDPOINTS.refreshPaymentAccount, PaymentAccountDto, {
      params: { storeId },
    });
  }

  disconnectPaymentAccount(storeId: string) {
    return this.send(ENDPOINTS.disconnectPaymentAccount, PaymentAccountDto, {
      params: { storeId },
    });
  }

  renameStore(storeId: string, input: { name: string; branch: string | null }) {
    return this.send(ENDPOINTS.updateStore, MerchantStoreDto, { params: { storeId }, body: input });
  }

  archiveStore(storeId: string, reason: string | null) {
    return this.send(ENDPOINTS.archiveStore, ArchivedStoreDto, { params: { storeId }, body: { reason } });
  }

  getMetrics(window: MetricsWindowInput) {
    return this.send(ENDPOINTS.getMerchantMetrics, StoreMetricsDto, {
      query: { storeId: window.storeId, from: window.from, to: window.to },
    });
  }

  listProducts(storeId: string) {
    return this.send(ENDPOINTS.listMerchantProducts, MerchantProductListDto, {
      params: { storeId },
    });
  }

  getProductByBarcode(storeId: string, barcode: string) {
    return this.send(ENDPOINTS.getMerchantProductByBarcode, MerchantProductDto, {
      params: { storeId, barcode },
    });
  }

  saveProductByBarcode(storeId: string, barcode: string, input: SaveProductByBarcodeRequest) {
    return this.send(ENDPOINTS.saveMerchantProductByBarcode, MerchantProductDto, {
      params: { storeId, barcode },
      body: input,
    });
  }

  removeProductByBarcode(storeId: string, barcode: string) {
    return this.sendNoContent(ENDPOINTS.removeMerchantProductByBarcode, {
      params: { storeId, barcode },
    });
  }

  listStaff() {
    return this.send(ENDPOINTS.merchantStaff, MerchantStaffResponse);
  }

  createStaff(input: CreateReviewerRequest) {
    return this.send(ENDPOINTS.createMerchantStaff, MerchantStaffReviewerDto, { body: input });
  }

  assignStaffStores(reviewerId: string, storeIds: readonly string[]) {
    const body: AssignReviewerStoresRequest = { storeIds: [...storeIds] };
    return this.send(ENDPOINTS.assignMerchantStaffStores, MerchantStaffReviewerDto, {
      params: { reviewerId },
      body,
    });
  }

  removeStaff(reviewerId: string) {
    return this.sendNoContent(ENDPOINTS.removeMerchantStaff, { params: { reviewerId } });
  }

  private async send<S extends z.ZodMiniType>(
    endpoint: Endpoint,
    schema: S,
    options: SendOptions = {},
  ): Promise<ApiResult<z.infer<S>>> {
    const performed = await this.perform(endpoint, options);
    if (!performed.ok) return performed.failure;
    const { response, json } = performed;
    const meta = responseMeta(response);
    if (response.ok) {
      const parsed = schema.safeParse(json);
      return parsed.success
        ? success(parsed.data as z.infer<S>, response.status)
        : failure('invalid-response', response.status, meta);
    }
    return failure(this.errorCode(json), response.status, meta);
  }

  /** A mutation that answers `204 No Content`: success has no body to validate (#338). */
  private async sendNoContent(
    endpoint: Endpoint,
    options: SendOptions = {},
  ): Promise<ApiResult<{ readonly removed: true }>> {
    const performed = await this.perform(endpoint, options);
    if (!performed.ok) return performed.failure;
    const { response, json } = performed;
    if (response.ok) return success({ removed: true as const }, response.status);
    return failure(this.errorCode(json), response.status, responseMeta(response));
  }

  /** The API's stable error code, or `invalid-response` when the body is not the shared error. */
  private errorCode(json: unknown): ApiErrorCode {
    const error = ErrorDto.safeParse(json);
    return error.success ? error.data.error.code : 'invalid-response';
  }

  /**
   * One HTTP round trip, returning the response and its parsed body (or the network failure).
   * Both `send` and `sendNoContent` share it, so the session cookie, CSRF header and timeout are
   * configured in one place.
   */
  private async perform(
    endpoint: Endpoint,
    options: SendOptions,
  ): Promise<
    | { readonly ok: true; readonly response: Response; readonly json: unknown }
    | { readonly ok: false; readonly failure: ApiResult<never> }
  > {
    // The credential is the HttpOnly session cookie: no Authorization header. `credentials:
    // 'same-origin'` makes `fetch` send (and accept) it on every merchant call; the CSRF header
    // is harmless on GETs and required by the API on cookie-authenticated mutations.
    const headers: Record<string, string> = {
      accept: 'application/json',
      [MERCHANT_CSRF_HEADER]: MERCHANT_CSRF_HEADER_VALUE,
    };
    const init: RequestInit = { method: endpoint.method, headers, credentials: 'same-origin' };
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
      return { ok: false, failure: failure('network-unavailable', 0) };
    }
    const json = await response.json().catch(() => undefined);
    return { ok: true, response, json };
  }
}

interface SendOptions {
  readonly params?: Params;
  readonly query?: Params;
  readonly body?: unknown;
}
