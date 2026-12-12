import type {
  CatalogTemplateDto,
  CodiStatusDto,
  CreateReviewerRequest,
  GoogleSignInRequest,
  HourlySalesDto,
  MerchantDto,
  MerchantSessionDto,
  MerchantSignedOutResponse,
  MerchantProductDto,
  MerchantProductListDto,
  MerchantStaffResponse,
  MerchantStaffReviewerDto,
  ArchivedStoreDto,
  MerchantStoreDto,
  MerchantStoresResponse,
  MexicanTimeZoneDto,
  PaymentAccountDto,
  SaveProductByBarcodeRequest,
  StoreMetricsDto,
  StoreProfileDto,
  SuspensionReasonDto,
} from '@al-tiro/contracts';
import { MIN_MERCHANT_PASSWORD_LENGTH } from '@al-tiro/contracts';
import { Barcode } from '@al-tiro/domain';
import { failure, success, type ApiErrorCode, type ApiResult } from './shopper-api';
import type {
  ConnectPaymentAccountInput,
  CreateStoreInput,
  MerchantApi,
  MetricsWindowInput,
  RotatePaymentAccountInput,
  SignInInput,
  SignUpInput,
} from './merchant-api';

/** `Abarrotes La Esquina` → `abarrotes-la-esquina` (same rule the API uses). */
export const entryCodeFor = (name: string): string => {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '');
  return slug.length >= 2 ? slug : 'tienda';
};

/** What the fake dashboard reports. Missing pieces default to an empty store. */
export interface InMemoryMetricsScript {
  readonly salesCentavos: number;
  readonly transactions: number;
  readonly averageTicketCentavos: number;
  readonly byHour?: readonly HourlySalesDto[];
  readonly checks?: { readonly total: number; readonly matched: number; readonly mismatch: number };
  readonly checkRate?: number;
  /** True for the fictional store that shows demonstration data (#108). */
  readonly demoData?: boolean;
  /** Simulated payments, reported apart from every real number (#397). */
  readonly simulatedSalesCentavos?: number;
  readonly simulatedTransactions?: number;
}

/** What Google would assert for an ID token: the verified name and email (ADR-0012). */
export interface InMemoryGoogleAccount {
  readonly name: string;
  readonly email: string;
}

export interface InMemoryMerchantApiOptions {
  /** What the fake verifier reports when a store connects (`PENDING` by default, like pey). */
  readonly codiStatus?: CodiStatusDto | null;
  /** What a refresh does: `live` activates the CoDi account, `error` marks it failed/suspended. */
  readonly refreshTo?: 'live' | 'error';
  /** When set, connecting an account returns it suspended with this reason (as pey could). */
  readonly suspension?: SuspensionReasonDto | null;
  readonly copiedProducts?: number;
  /**
   * The catalog template the fake deployment offers to `/alta` (#296). Defaults to the `demo`
   * fixture, like `APP_ENV=debug`; `null` scripts a production deployment, where a new store
   * starts with an empty catalog and the screen sends no `copyCatalogFrom`.
   */
  readonly catalogTemplate?: CatalogTemplateDto | null;
  /**
   * Whether the deployment lets this merchant's stores use their own pey account (`true` by
   * default). With `false` the stores run in hackathon demo mode, like the API (#31): connecting
   * answers a simulated `ACTIVE` account that stays `demo`, keeps no ids and rotates nothing.
   * HACKATHON(#31): remove after Hackatón México 2026
   */
  readonly livePaymentsAllowed?: boolean;
  /** The webhook URL the fake API reports (`null` scripts the missing-URL error state). */
  readonly webhookUrl?: string | null;
  /** Session lifetime in hours (12 by default, like the API). */
  readonly sessionHours?: number;
  /** The metrics every owned store reports. Defaults to a store without sales. */
  readonly metrics?: InMemoryMetricsScript;
  /**
   * The zone the fake stores report (in the list and in their metrics), `America/Mexico_City` by
   * default. Scripting it lets the dashboard tests exercise a store outside Mexico City (#153).
   */
  readonly timeZone?: MexicanTimeZoneDto;
  /**
   * Scripted Google identities: ID token → the verified account Google would assert. A token that
   * is not in the script answers `401 invalid-credentials`, like a forged token at the API.
   */
  readonly googleAccounts?: Readonly<Record<string, InMemoryGoogleAccount>>;
  /** When true, Google sign-in answers 503 `identity-provider-unavailable` (JWKS unreachable). */
  readonly googleUnavailable?: boolean;
  /** What the fake reports as a reviewer's exit checks in the audit window (#338, `0` default). */
  readonly staffChecksInWindow?: number;
  readonly now?: () => Date;
}

interface Account {
  readonly merchant: MerchantDto;
  /** `null` for a merchant created through Google: password login can never match (ADR-0012). */
  readonly password: string | null;
}

/** One reviewer the fake seller created (#338): an account plus its store assignments. */
interface ReviewerRecord {
  readonly id: string;
  readonly sellerId: string;
  readonly name: string;
  readonly email: string;
  readonly storeIds: readonly string[];
  /** What the fake audit checks report inside the window (`staffChecksInWindow`). */
  readonly checksInWindow: number;
  readonly createdAt: string;
}

const SESSION_HOURS = 12;
const DEFAULT_WEBHOOK_BASE = 'https://api.altiro.mx';

/**
 * How long the retired webhook secret keeps verifying deliveries after a rotation (issue #109).
 * The API owns the real window; the fake only mirrors it so the screen can show the deadline.
 */
const ROTATION_OVERLAP_HOURS = 24;

/** How many stores a single test can register before the fake runs out of ids. */
const MAX_STORES = 100;

/**
 * Adapter: a scripted merchant API for tests and demos. It keeps accounts, one active session,
 * stores and payment accounts in memory and mirrors the API's status codes, so screens can be
 * exercised through every state (signed out, email taken, waiting for pey, live) without a server.
 *
 * The session is an internal "active session", the fake equivalent of the API's HttpOnly cookie:
 * sign-up/sign-in (password or Google) open it, sign-out closes it, and every other call answers
 * `unauthorized` without one. Three knobs are public and mutable so a test can change the world
 * between steps: `fail` makes calls fail with a code, `unauthorized` makes merchant calls answer
 * 401, and `googleUnavailable` makes Google sign-in answer 503.
 */
export class InMemoryMerchantApi implements MerchantApi {
  /** When set, every call fails with this code (switch it between steps in a test). */
  fail: ApiErrorCode | null;
  /** When true, merchant calls answer 401: the stored session is no longer valid. */
  unauthorized: boolean;
  /** When true, sign-in with Google answers 503: Google's keys could not be reached. */
  googleUnavailable: boolean;

  readonly requests: CreateStoreInput[] = [];
  readonly connectRequests: ConnectPaymentAccountInput[] = [];
  readonly rotateRequests: RotatePaymentAccountInput[] = [];
  readonly disconnectRequests: string[] = [];
  readonly signUpRequests: SignUpInput[] = [];
  readonly signInRequests: SignInInput[] = [];
  readonly googleSignInRequests: GoogleSignInRequest[] = [];
  readonly metricsRequests: MetricsWindowInput[] = [];
  /** Every product save the screen made, so a test can assert the exact body and status. */
  readonly productSaves: { storeId: string; barcode: string; input: SaveProductByBarcodeRequest }[] = [];
  /** Every product removal the confirmation requested (#386), in order. */
  readonly productRemovals: { readonly storeId: string; readonly barcode: string }[] = [];
  readonly createStaffRequests: CreateReviewerRequest[] = [];
  readonly assignStaffRequests: {
    readonly reviewerId: string;
    readonly storeIds: readonly string[];
  }[] = [];
  readonly removeStaffRequests: string[] = [];

  private readonly accounts = new Map<string, Account>();
  /** The scripted Google identities: ID token → verified account. */
  private readonly googleAccounts = new Map<string, InMemoryGoogleAccount>();
  /** The fake cookie jar: one signed-in merchant at a time, exactly like one browser profile. */
  private active: MerchantSessionDto | null = null;
  private readonly stores = new Map<string, StoreProfileDto>();
  /** Which merchant owns each store: the fake enforces the same tenant boundary as the API. */
  private readonly storeOwners = new Map<string, string>();
  private readonly paymentAccounts = new Map<string, PaymentAccountDto>();
  /** Each store's catalog, keyed by store id: the fake equivalent of the API's product table. */
  private readonly products = new Map<string, readonly MerchantProductDto[]>();
  /** The reviewers the fake sellers created (#338), oldest first. */
  private readonly reviewers: ReviewerRecord[] = [];
  private readonly now: () => Date;
  private merchantCount = 0;
  private storeCount = 0;
  private reviewerCount = 0;
  private sessionCount = 0;

  constructor(private readonly options: InMemoryMerchantApiOptions = {}) {
    this.fail = null;
    this.unauthorized = false;
    this.googleUnavailable = options.googleUnavailable ?? false;
    for (const [idToken, account] of Object.entries(options.googleAccounts ?? {})) {
      this.googleAccounts.set(idToken, account);
    }
    this.now = options.now ?? (() => new Date());
  }

  signUp(input: SignUpInput): Promise<ApiResult<MerchantSessionDto>> {
    this.signUpRequests.push(input);
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (input.password.length < 10) return Promise.resolve(failure('validation-failed', 400));

    const email = input.email.trim().toLowerCase();
    if (this.accounts.has(email)) return Promise.resolve(failure('email-taken', 409));

    const merchant: MerchantDto = {
      id: `merchant-${++this.merchantCount}`,
      name: input.name.trim(),
      email,
      // The API defaults an older client to `seller`; the PWA always sends the chosen role.
      role: input.role ?? 'seller',
      storeId: null,
    };
    this.accounts.set(email, { merchant, password: input.password });
    return Promise.resolve(success(this.openSession(merchant), 201));
  }

  signIn(input: SignInInput): Promise<ApiResult<MerchantSessionDto>> {
    this.signInRequests.push(input);
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    const account = this.accounts.get(input.email.trim().toLowerCase());
    // Same answer for an unknown email and a wrong password: no account enumeration.
    if (!account || account.password !== input.password) {
      return Promise.resolve(failure('invalid-credentials', 401));
    }
    return Promise.resolve(success(this.openSession(account.merchant), 200));
  }

  /**
   * Mirrors `SignInMerchantWithGoogle` (#117, #173): an ID token scripted by the test signs in the
   * merchant Google asserted; first use creates a passwordless merchant, and an existing
   * passwordless account with the same verified email is linked instead of duplicated. A password
   * account is not linked until it proves ownership (#111): it answers `account-requires-password`
   * and the merchant signs in with the password. An unscripted token is rejected as forged (`401`),
   * and `googleUnavailable` scripts the unreachable-JWKS answer.
   */
  signInWithGoogle(
    idToken: string,
    role: 'buyer' | 'seller' = 'seller',
  ): Promise<ApiResult<MerchantSessionDto>> {
    const request: GoogleSignInRequest = { idToken, role };
    this.googleSignInRequests.push(request);
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (this.googleUnavailable) return Promise.resolve(failure('identity-provider-unavailable', 503));

    const googleAccount = this.googleAccounts.get(idToken);
    if (!googleAccount) return Promise.resolve(failure('invalid-credentials', 401));

    // Google verified the email, so casing never creates a second account (ADR-0012).
    const email = googleAccount.email.trim().toLowerCase();
    const existing = this.accounts.get(email);
    if (existing) {
      // Only a passwordless account may be linked: password sign-up never proved the address.
      return Promise.resolve(
        existing.password === null
          ? success(this.openSession(existing.merchant), 200)
          : failure('account-requires-password', 409),
      );
    }

    const merchant: MerchantDto = {
      id: `merchant-${++this.merchantCount}`,
      name: googleAccount.name.trim() || email,
      email,
      // Google never creates a reviewer or an admin: the request may only ask for buyer/seller,
      // and the default stays the seller the merchant console has always used (#301).
      role: role === 'buyer' ? 'buyer' : 'seller',
      storeId: null,
    };
    // No password: this account only signs in through Google, like the API's passwordless merchant.
    this.accounts.set(email, { merchant, password: null });
    return Promise.resolve(success(this.openSession(merchant), 200));
  }

  /** Scripts a Google identity for a later `signInWithGoogle`, between steps of a test. */
  scriptGoogleAccount(idToken: string, account: InMemoryGoogleAccount): void {
    this.googleAccounts.set(idToken, account);
  }

  /** Revokes the active session. Idempotent, like the server: succeeds with none. */
  signOut(): Promise<ApiResult<MerchantSignedOutResponse>> {
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    this.active = null;
    return Promise.resolve(success({ signedOut: true as const }, 200));
  }

  me(): Promise<ApiResult<MerchantDto>> {
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    const session = this.activeSession();
    return Promise.resolve(session ? success(session.merchant, 200) : failure('unauthorized', 401));
  }

  createStore(input: CreateStoreInput): Promise<ApiResult<StoreProfileDto>> {
    this.requests.push(input);
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    const session = this.activeSession();
    if (!session) return Promise.resolve(failure('unauthorized', 401));

    const entryCode = entryCodeFor(input.name);
    if ([...this.stores.values()].some((store) => store.entryCode === entryCode)) {
      return Promise.resolve(failure('entry-code-taken', 409));
    }
    if (this.storeCount >= MAX_STORES) return Promise.resolve(failure('internal-error', 500));

    const store: StoreProfileDto = {
      id: `store-${++this.storeCount}`,
      name: input.name.trim(),
      branch: input.branch?.trim() || null,
      entryCode,
      paymentMode: 'demo',
      entryPath: `/s/${entryCode}`,
      // Same rule as the API: products copied only when the store asked for a catalog (#296).
      copiedProducts: input.copyCatalogFrom ? (this.options.copiedProducts ?? 3) : 0,
      livePaymentsAllowed: this.livePaymentsAllowed,
    };
    this.stores.set(store.id, store);
    this.storeOwners.set(store.id, session.merchant.id);
    return Promise.resolve(success(store, 201));
  }

  listStores(): Promise<ApiResult<MerchantStoresResponse>> {
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    const session = this.activeSession();
    if (!session) return Promise.resolve(failure('unauthorized', 401));

    // Oldest first, like the API. Another merchant's stores are never included, and the list is
    // computed from the live payment accounts so a connect/refresh/disconnect shows up next read.
    const stores = [...this.stores.entries()]
      .filter(([storeId]) => this.storeOwners.get(storeId) === session.merchant.id)
      .map(([storeId, store]) => this.merchantStoreOf(storeId, store));
    // `null` in production (the API's APP_ENV): `/alta` then creates the store without a copy.
    const catalogTemplate =
      this.options.catalogTemplate === undefined ? { entryCode: 'demo' } : this.options.catalogTemplate;
    return Promise.resolve(success({ stores, catalogTemplate }, 200));
  }

  getPaymentAccount(storeId: string): Promise<ApiResult<PaymentAccountDto>> {
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (!this.activeSession()) return Promise.resolve(failure('unauthorized', 401));
    if (!this.ownedStore(storeId)) return Promise.resolve(failure('store-not-found', 404));
    return Promise.resolve(success(this.accountOf(storeId), 200));
  }

  connectPaymentAccount(
    storeId: string,
    input: ConnectPaymentAccountInput,
  ): Promise<ApiResult<PaymentAccountDto>> {
    this.connectRequests.push(input);
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (!this.activeSession()) return Promise.resolve(failure('unauthorized', 401));
    if (!this.ownedStore(storeId)) return Promise.resolve(failure('store-not-found', 404));
    if (input.apiKey.trim().length < 8 || input.webhookSecret.trim().length < 8) {
      return Promise.resolve(failure('validation-failed', 400));
    }

    // HACKATHON(#31): remove after Hackatón México 2026
    // Demo mode: a simulated ACTIVE account, never live, and no pey ids kept.
    const demo = !this.livePaymentsAllowed;
    // The fake verifier answers like pey's `bank-account` read: PENDING unless scripted.
    const codiStatus = demo ? 'ACTIVE' : (this.options.codiStatus ?? 'PENDING');
    const suspensionReason = demo ? null : (this.options.suspension ?? null);
    const account: PaymentAccountDto = {
      storeId,
      connected: true,
      codiStatus,
      apiKeyId: demo ? null : input.apiKeyId?.trim() || null,
      bankAccountId: demo ? null : input.bankAccountId?.trim() || null,
      webhookUrl: this.webhookUrl(),
      paymentMode: codiStatus === 'ACTIVE' && this.livePaymentsAllowed ? 'live' : 'demo',
      livePaymentsAllowed: this.livePaymentsAllowed,
      suspendedAt: suspensionReason === null ? null : this.now().toISOString(),
      suspensionReason,
      // The first secret: nothing was retired, so there is no overlap window yet.
      webhookSecretRotatedAt: null,
      previousWebhookSecretExpiresAt: null,
    };
    this.paymentAccounts.set(storeId, account);
    return Promise.resolve(success(account, 200));
  }

  /**
   * Replaces the key and webhook secret of a connected account (issue #109). The new key charges
   * from now on and the retired secret keeps verifying deliveries until the overlap window ends.
   * Like the API, rotating a key that pey rejected clears the suspension: the store can charge
   * again. Suspensions pey still reports (CoDi `ERROR`, merchant pause) survive the rotation.
   */
  rotatePaymentAccount(
    storeId: string,
    input: RotatePaymentAccountInput,
  ): Promise<ApiResult<PaymentAccountDto>> {
    this.rotateRequests.push(input);
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (!this.activeSession()) return Promise.resolve(failure('unauthorized', 401));
    if (!this.ownedStore(storeId)) return Promise.resolve(failure('store-not-found', 404));
    const current = this.paymentAccounts.get(storeId);
    if (!current?.connected) return Promise.resolve(failure('store-not-connected', 409));
    if (input.apiKey.trim().length < 8 || input.webhookSecret.trim().length < 8) {
      return Promise.resolve(failure('validation-failed', 400));
    }

    const rotatedAt = this.now();
    // HACKATHON(#31): remove after Hackatón México 2026
    if (!this.livePaymentsAllowed) {
      // Demo mode: nothing was stored, so nothing is retired and there is no overlap window.
      const resumedDemo = current.suspensionReason !== 'merchant';
      const next: PaymentAccountDto = {
        ...current,
        codiStatus: 'ACTIVE',
        apiKeyId: null,
        bankAccountId: null,
        paymentMode: 'demo',
        suspendedAt: resumedDemo ? null : current.suspendedAt,
        suspensionReason: resumedDemo ? null : current.suspensionReason,
        webhookSecretRotatedAt: rotatedAt.toISOString(),
        previousWebhookSecretExpiresAt: null,
      };
      this.paymentAccounts.set(storeId, next);
      return Promise.resolve(success(next, 200));
    }
    const resumed = current.suspensionReason === 'key-rejected';
    const codiStatus = current.codiStatus;
    const next: PaymentAccountDto = {
      ...current,
      // Omitted optional fields keep what is on file, as the API does.
      apiKeyId: input.apiKeyId?.trim() || current.apiKeyId,
      bankAccountId: input.bankAccountId?.trim() || current.bankAccountId,
      paymentMode:
        resumed && codiStatus === 'ACTIVE' && this.livePaymentsAllowed ? 'live' : current.paymentMode,
      suspendedAt: resumed ? null : current.suspendedAt,
      suspensionReason: resumed ? null : current.suspensionReason,
      webhookSecretRotatedAt: rotatedAt.toISOString(),
      previousWebhookSecretExpiresAt: new Date(
        rotatedAt.getTime() + ROTATION_OVERLAP_HOURS * 60 * 60 * 1000,
      ).toISOString(),
    };
    this.paymentAccounts.set(storeId, next);
    return Promise.resolve(success(next, 200));
  }

  refreshPaymentAccount(storeId: string): Promise<ApiResult<PaymentAccountDto>> {
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (!this.activeSession()) return Promise.resolve(failure('unauthorized', 401));
    if (!this.ownedStore(storeId)) return Promise.resolve(failure('store-not-found', 404));
    const current = this.paymentAccounts.get(storeId);
    if (!current?.connected) return Promise.resolve(failure('store-not-connected', 409));

    // `refreshTo` is how a test walks the pey activation: PENDING → ACTIVE, or → ERROR. In
    // demo mode (HACKATHON(#31): remove after Hackatón México 2026) the simulated account is
    // always active and never live.
    const next: PaymentAccountDto = !this.livePaymentsAllowed
      ? { ...current, codiStatus: 'ACTIVE', paymentMode: 'demo', suspendedAt: null, suspensionReason: null }
      : this.options.refreshTo === 'live'
        ? {
            ...current,
            codiStatus: 'ACTIVE',
            paymentMode: this.livePaymentsAllowed ? 'live' : 'demo',
            suspendedAt: null,
            suspensionReason: null,
          }
        : this.options.refreshTo === 'error'
          ? {
              ...current,
              codiStatus: 'ERROR',
              paymentMode: 'demo',
              suspendedAt: current.suspendedAt ?? this.now().toISOString(),
              suspensionReason: current.suspensionReason ?? 'account-error',
            }
          : current;
    this.paymentAccounts.set(storeId, next);
    return Promise.resolve(success(next, 200));
  }

  disconnectPaymentAccount(storeId: string): Promise<ApiResult<PaymentAccountDto>> {
    this.disconnectRequests.push(storeId);
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (!this.activeSession()) return Promise.resolve(failure('unauthorized', 401));
    if (!this.ownedStore(storeId)) return Promise.resolve(failure('store-not-found', 404));
    // Offboarding is idempotent: deleting an account that is already gone is a success.
    this.paymentAccounts.delete(storeId);
    return Promise.resolve(success(this.accountOf(storeId), 200));
  }

  renameStore(
    storeId: string,
    input: { name: string; branch: string | null },
  ): Promise<ApiResult<MerchantStoreDto>> {
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (!this.activeSession()) return Promise.resolve(failure('unauthorized', 401));
    const store = this.ownedStore(storeId);
    if (!store) return Promise.resolve(failure('store-not-found', 404));
    const name = input.name.trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 80) return Promise.resolve(failure('validation-failed', 400));
    const branch = input.branch?.trim().replace(/\s+/g, ' ') || null;
    const renamed = { ...store, name, branch };
    this.stores.set(storeId, renamed);
    return Promise.resolve(success(this.merchantStoreOf(storeId, renamed), 200));
  }

  /** Archived ids with the instant, so archiving again answers the first record (#385). */
  private readonly archived = new Map<string, string>();

  archiveStore(storeId: string): Promise<ApiResult<ArchivedStoreDto>> {
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    const session = this.activeSession();
    if (!session) return Promise.resolve(failure('unauthorized', 401));
    if (this.storeOwners.get(storeId) !== session.merchant.id) {
      return Promise.resolve(failure('store-not-found', 404));
    }
    const archivedAt = this.archived.get(storeId) ?? this.now().toISOString();
    this.archived.set(storeId, archivedAt);
    // Out of every list: the store and its account leave this fake like they leave the API.
    this.stores.delete(storeId);
    this.paymentAccounts.delete(storeId);
    return Promise.resolve(success({ id: storeId, archivedAt }, 200));
  }

  /** Scripts a suspended account for screen tests (the real API learns it from pey). */
  setSuspension(storeId: string, reason: SuspensionReasonDto | null): void {
    const current = this.paymentAccounts.get(storeId);
    if (!current) throw new Error(`Store ${storeId} has no connected payment account`);
    this.paymentAccounts.set(storeId, {
      ...current,
      suspendedAt: reason === null ? null : this.now().toISOString(),
      suspensionReason: reason,
    });
  }

  /** Expires the active session, as if its 12 hours had passed. */
  expireSessions(): void {
    if (this.active) this.active = { ...this.active, expiresAt: '2000-01-01T00:00:00.000Z' };
  }

  /** Scripts the store's catalog for a screen test (the API learns it from the seller's loads). */
  seedProducts(storeId: string, products: readonly MerchantProductDto[]): void {
    this.products.set(storeId, products);
  }

  listProducts(storeId: string): Promise<ApiResult<MerchantProductListDto>> {
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (!this.activeSession()) return Promise.resolve(failure('unauthorized', 401));
    if (!this.ownedStore(storeId)) return Promise.resolve(failure('store-not-found', 404));
    const products = [...(this.products.get(storeId) ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    return Promise.resolve(
      success({ products, missingTax: products.filter((product) => product.tax === null).length }, 200),
    );
  }

  getProductByBarcode(storeId: string, barcode: string): Promise<ApiResult<MerchantProductDto>> {
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (!this.activeSession()) return Promise.resolve(failure('unauthorized', 401));
    if (!this.ownedStore(storeId)) return Promise.resolve(failure('store-not-found', 404));
    const code = this.normalizedBarcode(barcode);
    if (code === null) return Promise.resolve(failure('invalid-barcode', 422));
    const product = (this.products.get(storeId) ?? []).find((candidate) => candidate.barcode === code);
    return Promise.resolve(product ? success(product, 200) : failure('product-not-found', 404));
  }

  saveProductByBarcode(
    storeId: string,
    barcode: string,
    input: SaveProductByBarcodeRequest,
  ): Promise<ApiResult<MerchantProductDto>> {
    this.productSaves.push({ storeId, barcode, input });
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (!this.activeSession()) return Promise.resolve(failure('unauthorized', 401));
    if (!this.ownedStore(storeId)) return Promise.resolve(failure('store-not-found', 404));
    const code = this.normalizedBarcode(barcode);
    if (code === null) return Promise.resolve(failure('invalid-barcode', 422));
    const name = input.name.trim();
    // Same contract rules as the API: 1-80 characters and integer centavos in (0, MXN 99,999.99].
    if (name.length === 0 || name.length > 80) return Promise.resolve(failure('validation-failed', 400));
    if (
      !Number.isInteger(input.priceCentavos) ||
      input.priceCentavos <= 0 ||
      input.priceCentavos > 9_999_999
    ) {
      return Promise.resolve(failure('validation-failed', 400));
    }

    const products = [...(this.products.get(storeId) ?? [])];
    const existing = products.find((product) => product.barcode === code);
    const product: MerchantProductDto = existing
      ? { ...existing, name, priceCentavos: input.priceCentavos }
      : {
          id: `${storeId}-bc-${code}`,
          name,
          pricing: 'unit',
          priceCentavos: input.priceCentavos,
          barcode: code,
          itemCode: null,
          tax: null,
          taxConfirmedAt: null,
        };
    this.products.set(
      storeId,
      existing
        ? products.map((candidate) => (candidate.barcode === code ? product : candidate))
        : [...products, product],
    );
    return Promise.resolve(success(product, existing ? 200 : 201));
  }

  /**
   * Soft-deletes the product for a barcode (#386): the fake drops it from the store's catalog, so
   * the next list and lookup no longer see it. Loading the barcode again recreates it because
   * `saveProductByBarcode` is idempotent by barcode, exactly like the API's soft delete.
   */
  removeProductByBarcode(storeId: string, barcode: string): Promise<ApiResult<{ readonly removed: true }>> {
    this.productRemovals.push({ storeId, barcode });
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (!this.activeSession()) return Promise.resolve(failure('unauthorized', 401));
    if (!this.ownedStore(storeId)) return Promise.resolve(failure('store-not-found', 404));
    const code = this.normalizedBarcode(barcode);
    if (code === null) return Promise.resolve(failure('invalid-barcode', 422));
    const products = this.products.get(storeId) ?? [];
    if (!products.some((product) => product.barcode === code)) {
      return Promise.resolve(failure('product-not-found', 404));
    }
    this.products.set(
      storeId,
      products.filter((product) => product.barcode !== code),
    );
    return Promise.resolve(success({ removed: true as const }, 204));
  }

  /** The barcode as the domain understands it, or `null` when it is not a retail code. */
  private normalizedBarcode(raw: string): string | null {
    const parsed = Barcode.parse(raw);
    return parsed.ok ? parsed.value.value : null;
  }

  getMetrics(window: MetricsWindowInput): Promise<ApiResult<StoreMetricsDto>> {
    this.metricsRequests.push(window);
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    if (!this.activeSession()) return Promise.resolve(failure('unauthorized', 401));
    const store = this.ownedStore(window.storeId);
    if (!store) return Promise.resolve(failure('store-not-found', 404));

    const script = this.options.metrics;
    const salesByHour = new Map((script?.byHour ?? []).map((bucket) => [bucket.hour, bucket]));
    const byHour = Array.from(
      { length: 24 },
      (_, hour) => salesByHour.get(hour) ?? { hour, transactions: 0, salesCentavos: 0 },
    );
    return Promise.resolve(
      success(
        {
          storeId: store.id,
          storeName: store.name,
          from: window.from,
          to: window.to,
          timezone: this.storeTimeZone(),
          salesCentavos: script?.salesCentavos ?? 0,
          transactions: script?.transactions ?? 0,
          simulatedSalesCentavos: script?.simulatedSalesCentavos ?? 0,
          simulatedTransactions: script?.simulatedTransactions ?? 0,
          averageTicketCentavos: script?.averageTicketCentavos ?? 0,
          byHour,
          checks: script?.checks ?? { total: 0, matched: 0, mismatch: 0 },
          checkRate: script?.checkRate ?? 0,
          demoData: script?.demoData ?? false,
        },
        200,
      ),
    );
  }

  listStaff(): Promise<ApiResult<MerchantStaffResponse>> {
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    const seller = this.activeSeller();
    if (!seller) return Promise.resolve(failure(this.activeSession() ? 'forbidden' : 'unauthorized', 403));
    const reviewers = this.reviewers
      .filter((reviewer) => reviewer.sellerId === seller.id)
      .map((reviewer) => this.reviewerDto(reviewer));
    return Promise.resolve(success({ reviewers }, 200));
  }

  createStaff(input: CreateReviewerRequest): Promise<ApiResult<MerchantStaffReviewerDto>> {
    this.createStaffRequests.push(input);
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    const seller = this.activeSeller();
    if (!seller) {
      return Promise.resolve(
        failure(this.activeSession() ? 'forbidden' : 'unauthorized', this.activeSession() ? 403 : 401),
      );
    }

    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    if (name.length < 2 || name.length > 80) return Promise.resolve(failure('validation-failed', 400));
    if (email.length < 5 || email.length > 254) return Promise.resolve(failure('validation-failed', 400));
    if (input.temporaryPassword.length < MIN_MERCHANT_PASSWORD_LENGTH) {
      return Promise.resolve(failure('validation-failed', 400));
    }
    if (this.accounts.has(email)) return Promise.resolve(failure('email-in-use', 409));
    if (input.storeIds.some((storeId) => !this.ownedStore(storeId))) {
      return Promise.resolve(failure('store-not-found', 404));
    }

    const merchant: MerchantDto = {
      id: `merchant-${++this.merchantCount}`,
      name,
      email,
      role: 'reviewer',
      storeId: input.storeIds[0] ?? null,
    };
    this.accounts.set(email, { merchant, password: input.temporaryPassword });
    const reviewer: ReviewerRecord = {
      id: merchant.id,
      sellerId: seller.id,
      name,
      email,
      storeIds: [...input.storeIds],
      checksInWindow: this.options.staffChecksInWindow ?? 0,
      createdAt: this.now().toISOString(),
    };
    this.reviewers.push(reviewer);
    return Promise.resolve(success(this.reviewerDto(reviewer), 201));
  }

  assignStaffStores(
    reviewerId: string,
    storeIds: readonly string[],
  ): Promise<ApiResult<MerchantStaffReviewerDto>> {
    this.assignStaffRequests.push({ reviewerId, storeIds: [...storeIds] });
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    const seller = this.activeSeller();
    if (!seller) {
      return Promise.resolve(
        failure(this.activeSession() ? 'forbidden' : 'unauthorized', this.activeSession() ? 403 : 401),
      );
    }
    const reviewer = this.reviewers.find(
      (record) => record.id === reviewerId && record.sellerId === seller.id,
    );
    if (!reviewer) return Promise.resolve(failure('not-found', 404));
    if (storeIds.some((storeId) => !this.ownedStore(storeId))) {
      return Promise.resolve(failure('store-not-found', 404));
    }
    const next: ReviewerRecord = { ...reviewer, storeIds: [...storeIds] };
    this.replaceReviewer(next);
    return Promise.resolve(success(this.reviewerDto(next), 200));
  }

  removeStaff(reviewerId: string): Promise<ApiResult<{ readonly removed: true }>> {
    this.removeStaffRequests.push(reviewerId);
    if (this.fail) return Promise.resolve(failure(this.fail, 400));
    const seller = this.activeSeller();
    if (!seller) {
      return Promise.resolve(
        failure(this.activeSession() ? 'forbidden' : 'unauthorized', this.activeSession() ? 403 : 401),
      );
    }
    const reviewer = this.reviewers.find(
      (record) => record.id === reviewerId && record.sellerId === seller.id,
    );
    if (!reviewer) return Promise.resolve(failure('not-found', 404));
    this.reviewers.splice(this.reviewers.indexOf(reviewer), 1);
    // Removing a reviewer disables the account: its credential stops working at once.
    this.accounts.delete(reviewer.email);
    return Promise.resolve(success({ removed: true as const }, 204));
  }

  /** The signed-in seller, or `null` when there is no session or the role is not a seller. */
  private activeSeller(): MerchantDto | null {
    const session = this.activeSession();
    return session?.merchant.role === 'seller' ? session.merchant : null;
  }

  private replaceReviewer(next: ReviewerRecord): void {
    const index = this.reviewers.findIndex((record) => record.id === next.id);
    if (index >= 0) this.reviewers[index] = next;
  }

  /** One reviewer as the staff screen reads it: stores filtered to this seller's own stores. */
  private reviewerDto(reviewer: ReviewerRecord): MerchantStaffReviewerDto {
    return {
      id: reviewer.id,
      name: reviewer.name,
      email: reviewer.email,
      stores: reviewer.storeIds
        .map((storeId) => this.stores.get(storeId))
        .filter((store): store is StoreProfileDto => store !== undefined)
        .map((store) => ({ id: store.id, name: store.name })),
      checksInWindow: reviewer.checksInWindow,
      createdAt: reviewer.createdAt,
    };
  }

  /**
   * The store when the active session owns it. Another merchant's store answers
   * `store-not-found`, the same as the API: the tenant boundary is a 404, never a hint that the
   * store exists.
   */
  private ownedStore(storeId: string): StoreProfileDto | null {
    const session = this.activeSession();
    if (!session || this.storeOwners.get(storeId) !== session.merchant.id) return null;
    return this.stores.get(storeId) ?? null;
  }

  /** A store as the list reports it: the store record plus its live payment-account summary. */
  private merchantStoreOf(storeId: string, store: StoreProfileDto): MerchantStoreDto {
    const account = this.accountOf(storeId);
    return {
      id: store.id,
      name: store.name,
      branch: store.branch,
      entryCode: store.entryCode,
      paymentMode: account.paymentMode,
      timeZone: this.storeTimeZone(),
      connected: account.connected,
      codiStatus: account.codiStatus,
      suspendedAt: account.suspendedAt,
      suspensionReason: account.suspensionReason,
      livePaymentsAllowed: this.livePaymentsAllowed,
    };
  }

  /** Opens the fake session (the cookie the browser would receive) and returns its DTO. */
  private openSession(merchant: MerchantDto): MerchantSessionDto {
    const session: MerchantSessionDto = {
      token: `merchant-token-${++this.sessionCount}`,
      expiresAt: new Date(this.now().getTime() + SESSION_HOURS * 60 * 60 * 1000).toISOString(),
      merchant,
    };
    this.active = session;
    return session;
  }

  /** The signed-in session, or `null` when there is none, it expired, or a test forced a 401. */
  private activeSession(): MerchantSessionDto | null {
    if (this.unauthorized || !this.active) return null;
    if (new Date(this.active.expiresAt) <= this.now()) {
      this.active = null;
      return null;
    }
    return this.active;
  }

  private accountOf(storeId: string): PaymentAccountDto {
    return (
      this.paymentAccounts.get(storeId) ?? {
        storeId,
        connected: false,
        codiStatus: null,
        apiKeyId: null,
        bankAccountId: null,
        // The webhook URL exists before the merchant connects: they paste it into pey first.
        webhookUrl: this.webhookUrl(),
        paymentMode: 'demo',
        livePaymentsAllowed: this.livePaymentsAllowed,
        suspendedAt: null,
        suspensionReason: null,
        webhookSecretRotatedAt: null,
        previousWebhookSecretExpiresAt: null,
      }
    );
  }

  /** The store zone the fake reports; the real API reads it from the store's invoicing profile. */
  private storeTimeZone(): MexicanTimeZoneDto {
    return this.options.timeZone ?? 'America/Mexico_City';
  }

  private get livePaymentsAllowed(): boolean {
    return this.options.livePaymentsAllowed ?? true;
  }

  private webhookUrl(): string | null {
    return this.options.webhookUrl === undefined
      ? `${DEFAULT_WEBHOOK_BASE}/v1/webhooks/payments`
      : this.options.webhookUrl;
  }
}
