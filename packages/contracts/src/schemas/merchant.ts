import * as z from 'zod/mini';
import { MexicanTimeZoneDto } from './invoicing.js';
import { Id, Instant } from './primitives.js';
import { CatalogTemplateDto, PaymentModeDto } from './store.js';

/**
 * What a signed-in account is (ADR-0020). One account has exactly one role, and the API is the
 * only authority: the PWA uses it to pick the home screen and the menu, never to grant itself
 * access to a server resource — every privileged route checks the stored role again.
 */
export const AccountRoleDto = z.enum(['buyer', 'seller', 'reviewer', 'admin']);
export type AccountRoleDto = z.infer<typeof AccountRoleDto>;

/**
 * The account principal: the person who signs in. It keeps the historical `Merchant` name because
 * stores, sessions and identities are keyed by it; `role` is what makes it a buyer, seller,
 * reviewer or admin. A seller owns stores; a reviewer points at the one store where they verify.
 */
export const MerchantDto = z.object({
  id: Id,
  name: z.string(),
  email: z.string(),
  role: AccountRoleDto,
  /** The reviewer's store; `null` for every other role. */
  storeId: z.nullable(Id),
});
export type MerchantDto = z.infer<typeof MerchantDto>;

/**
 * The password minimum of the sign-up form. A seller creating a reviewer (#336) reads the same
 * constant, so the temporary password it hands out can never be weaker than the password a person
 * can choose at `/alta`.
 */
export const MIN_MERCHANT_PASSWORD_LENGTH = 10;

/** A password is long, not decorated: length is what actually helps. */
export const MerchantSignUpRequest = z.object({
  name: z.string().check(z.minLength(2), z.maxLength(80)),
  email: z.string().check(z.minLength(5), z.maxLength(254)),
  password: z.string().check(z.minLength(MIN_MERCHANT_PASSWORD_LENGTH), z.maxLength(200)),
  /**
   * The role the person chooses for their own account (`buyer` or `seller`). Omitted keeps the
   * historical `seller`, so an older client still creates a store owner. `reviewer` and `admin`
   * are never self-assigned: they are provisioned by the operator.
   */
  role: z.optional(AccountRoleDto),
});
export type MerchantSignUpRequest = z.infer<typeof MerchantSignUpRequest>;

export const MerchantSignInRequest = z.object({
  email: z.string().check(z.minLength(5), z.maxLength(254)),
  password: z.string().check(z.minLength(1), z.maxLength(200)),
});
export type MerchantSignInRequest = z.infer<typeof MerchantSignInRequest>;

/**
 * What the PWA sends after "Continuar con Google". The ID token is the signed JWT Google hands
 * the browser (Google Identity Services); the API verifies it with Google's JWKS and never trusts
 * the claims before that. Nothing secret travels here: the token is short-lived and audience-bound
 * to our client id.
 */
export const GoogleSignInRequest = z.object({
  idToken: z.string().check(z.minLength(20), z.maxLength(8_192)),
  /**
   * The role a **first-time** Google sign-in may create (#301): a shopper who tapped Google on the
   * way from a store is a buyer, not a seller. Only the roles a person may self-assign are
   * accepted; reviewer and admin are provisioned. An existing or linked account keeps its role.
   */
  role: z.optional(z.enum(['buyer', 'seller'])),
});
export type GoogleSignInRequest = z.infer<typeof GoogleSignInRequest>;

/**
 * The browser transport of the merchant session: an HttpOnly cookie, so JavaScript (and an XSS)
 * cannot read the credential. API clients keep using `Authorization: Bearer <token>`; both
 * authenticate the same server-side session. The staff token is unrelated.
 */
export const MERCHANT_SESSION_COOKIE = 'al_tiro_merchant';

/**
 * Header every merchant **mutation** must send when it authenticates with the cookie. A
 * cross-site form cannot set it, so it backs up `SameSite=Lax` as CSRF defence in depth. Bearer
 * clients do not need it (they have no ambient credential).
 */
export const MERCHANT_CSRF_HEADER = 'x-al-tiro-csrf';

/** The only accepted value of `MERCHANT_CSRF_HEADER`. */
export const MERCHANT_CSRF_HEADER_VALUE = '1';

/** Opaque bearer session: `Authorization: Bearer <token>`. Short-lived and revocable. */
export const MerchantSessionDto = z.object({
  token: z.string(),
  expiresAt: Instant,
  merchant: MerchantDto,
});
export type MerchantSessionDto = z.infer<typeof MerchantSessionDto>;

/**
 * `POST /v1/merchant/sessions/sign-out`: the server session is revoked and the cookie cleared.
 * Idempotent: signing out without a valid session still answers `true`.
 */
export const MerchantSignedOutResponse = z.object({ signedOut: z.literal(true) });
export type MerchantSignedOutResponse = z.infer<typeof MerchantSignedOutResponse>;

/** The merchant's CoDi registration state at pey (`GET /bank-account/{id}` → `codiStatus`). */
export const CodiStatusDto = z.enum(['PENDING', 'PROCESSING', 'ACTIVE', 'ERROR']);
export type CodiStatusDto = z.infer<typeof CodiStatusDto>;

/**
 * Why a connected payment account cannot charge: pey rejected the key, pey reports the CoDi
 * account in `ERROR`, or the merchant paused charges. The screen explains it; no new mode.
 */
export const SuspensionReasonDto = z.enum(['key-rejected', 'account-error', 'merchant']);
export type SuspensionReasonDto = z.infer<typeof SuspensionReasonDto>;

/**
 * What `/alta` step 2 sends. The two secrets travel once, over TLS, and are never returned:
 * they go to the `SecretStore`, and the store record keeps only their reference.
 */
export const ConnectPaymentAccountRequest = z.object({
  apiKey: z.string().check(z.minLength(8), z.maxLength(512)),
  webhookSecret: z.string().check(z.minLength(8), z.maxLength(512)),
  /** pey's id for the key (the `apiKeyId` every webhook carries). Optional. */
  apiKeyId: z.optional(z.string().check(z.maxLength(64))),
  /** The merchant's CoDi account (ULID). When sent, its status decides when charges go live. */
  bankAccountId: z.optional(z.string().check(z.maxLength(64))),
});
export type ConnectPaymentAccountRequest = z.infer<typeof ConnectPaymentAccountRequest>;

/**
 * What `/alta/pagos` sends to **replace** an already connected pey key and webhook secret
 * (rotation). The shape is the connect form's, but the meaning is different: the retired webhook
 * secret keeps authenticating deliveries for an overlap window, so a payment created before the
 * rotation still settles. Charging always uses the new key; the old one is never used again.
 */
export const RotatePaymentAccountRequest = z.object({
  apiKey: z.string().check(z.minLength(8), z.maxLength(512)),
  webhookSecret: z.string().check(z.minLength(8), z.maxLength(512)),
  /** pey's id for the **new** key; omitted keeps the webhook routable by the store URL. */
  apiKeyId: z.optional(z.string().check(z.maxLength(64))),
  /** The CoDi account, when it changed; omitted keeps the account already on file. */
  bankAccountId: z.optional(z.string().check(z.maxLength(64))),
});
export type RotatePaymentAccountRequest = z.infer<typeof RotatePaymentAccountRequest>;

/**
 * One store the signed-in merchant owns, as `/alta` and `/panel` list it. The payment-account
 * summary is what lets the screen say which step is next; the credentials never leave the API.
 */
export const MerchantStoreDto = z.object({
  id: Id,
  name: z.string(),
  branch: z.nullable(z.string()),
  entryCode: z.string(),
  paymentMode: PaymentModeDto,
  /**
   * The store's time zone (#146, #153): the local day of the dashboard window,
   * the hourly buckets and the CFDI's local time follow it. `America/Mexico_City` when the
   * store never chose one, which was the fixed zone of every store before #146.
   */
  timeZone: MexicanTimeZoneDto,
  /** A pey account is stored for this store (it may still be waiting for CoDi activation). */
  connected: z.boolean(),
  codiStatus: z.nullable(CodiStatusDto),
  suspendedAt: z.nullable(Instant),
  suspensionReason: z.nullable(SuspensionReasonDto),
  /**
   * Whether this store may use its merchant's own pey account. `false` during the hackathon for
   * every store but the team's (#31): it runs in demo mode, and the screens say so.
   * HACKATHON(#31): remove after Hackatón México 2026
   */
  livePaymentsAllowed: z.boolean(),
});
export type MerchantStoreDto = z.infer<typeof MerchantStoreDto>;

/**
 * `GET /v1/merchant/stores`: every store the caller owns, oldest first, plus the catalog
 * template `/alta` may copy into a new store. `catalogTemplate` is `null` when the deployment
 * offers none (production, ADR-0021): the screen then creates the store with no copy instead of
 * guessing an entry code (#296). Another merchant's stores are never included, and there is no
 * pagination yet (a chain is a later problem).
 */
export const MerchantStoresResponse = z.object({
  stores: z.array(MerchantStoreDto),
  catalogTemplate: z.nullable(CatalogTemplateDto),
});
export type MerchantStoresResponse = z.infer<typeof MerchantStoresResponse>;

/** The connection state, never the credentials. */
export const PaymentAccountDto = z.object({
  storeId: Id,
  connected: z.boolean(),
  codiStatus: z.nullable(CodiStatusDto),
  apiKeyId: z.nullable(z.string()),
  bankAccountId: z.nullable(z.string()),
  /**
   * The exact URL the merchant pastes into pey's portal (Developer → key → gear). Known from the
   * store as soon as it is created, so it is returned even before the account is connected;
   * `null` only for a response that has no request host to build it from.
   */
  webhookUrl: z.nullable(z.string()),
  paymentMode: PaymentModeDto,
  /**
   * Whether this store may use its merchant's own pey account on this deployment. During the
   * hackathon only the team's store may (#31): any other store runs in demo mode (its keys are
   * neither sent to pey nor kept), and the screen says so before the merchant pastes anything.
   * HACKATHON(#31): remove after Hackatón México 2026
   */
  livePaymentsAllowed: z.boolean(),
  /**
   * When the account stopped being able to charge and why. `null`/`null` while it can. A
   * suspension keeps the account (and its `paymentMode`): reconnecting or refreshing re-enables
   * charging; disconnecting removes the account.
   */
  suspendedAt: z.nullable(Instant),
  suspensionReason: z.nullable(SuspensionReasonDto),
  /**
   * When the current webhook secret was installed by a rotation; `null` when it was never rotated
   * (the account's first secret). Audit trail for "which credential is in force".
   */
  webhookSecretRotatedAt: z.nullable(Instant),
  /**
   * When the retired webhook secret stops authenticating deliveries: the end of the overlap
   * window that keeps in-flight payments settleable after a rotation. `null` when there is no
   * retired secret (never rotated, or the cleanup already dropped it).
   */
  previousWebhookSecretExpiresAt: z.nullable(Instant),
});
export type PaymentAccountDto = z.infer<typeof PaymentAccountDto>;

/**
 * One store of the seller's staff list (#336): the reviewer may verify receipts in it.
 */
export const MerchantStaffStoreDto = z.object({ id: Id, name: z.string() });
export type MerchantStaffStoreDto = z.infer<typeof MerchantStaffStoreDto>;

/**
 * One reviewer the seller created (#336). `checksInWindow` is how many exit checks it recorded
 * inside the audit window; the store list is always filtered to stores this seller owns.
 */
export const MerchantStaffReviewerDto = z.object({
  id: Id,
  name: z.string(),
  email: z.string(),
  stores: z.array(MerchantStaffStoreDto),
  checksInWindow: z.number(),
  createdAt: Instant,
});
export type MerchantStaffReviewerDto = z.infer<typeof MerchantStaffReviewerDto>;

/** `GET /v1/merchant/staff`: the seller's active reviewers, oldest first. */
export const MerchantStaffResponse = z.object({ reviewers: z.array(MerchantStaffReviewerDto) });
export type MerchantStaffResponse = z.infer<typeof MerchantStaffResponse>;

/**
 * `POST /v1/merchant/staff`: the seller creates a reviewer. `storeIds` may be empty (a reviewer
 * with no store cannot verify anything yet); every id must be a store the seller owns.
 */
export const CreateReviewerRequest = z.object({
  name: z.string().check(z.minLength(2), z.maxLength(80)),
  email: z.string().check(z.minLength(5), z.maxLength(254)),
  temporaryPassword: z.string().check(z.minLength(MIN_MERCHANT_PASSWORD_LENGTH), z.maxLength(200)),
  storeIds: z.array(Id),
});
export type CreateReviewerRequest = z.infer<typeof CreateReviewerRequest>;

/**
 * `PUT /v1/merchant/staff/{reviewerId}/stores`: replaces the reviewer's assignment in this
 * seller's stores; assignments to stores the seller does not own are left untouched (#336).
 */
export const AssignReviewerStoresRequest = z.object({ storeIds: z.array(Id) });
export type AssignReviewerStoresRequest = z.infer<typeof AssignReviewerStoresRequest>;
