import type { ApiErrorCode } from '../../services/api/shopper-api';

/**
 * What went wrong, in the terms the UI reasons about. The kind is the only thing the error
 * system needs to pick wording, severity and a way out; the code stays for logs and support.
 */
export type ErrorKind =
  /** No connection or a timeout: the request never reached the server. Safe to retry. */
  | 'offline'
  /** The server or the payment provider could not answer (5xx, provider down). */
  | 'unavailable'
  /** Too many attempts; the client must wait. */
  | 'rate-limited'
  /** The shopping visit ended or was not found: the shopper starts again from the entry. */
  | 'expired-visit'
  /**
   * The visit was paid and is complete. Not a failure: the receipt is still here and the shopper
   * starts a new purchase. Kept apart from `expired-visit` so nothing wipes the session id, which
   * is the receipt's only credential (#292).
   */
  | 'visit-paid'
  /** The thing is gone (store, product, receipt, checkout): look somewhere else. */
  | 'not-found'
  /** The state changed under the shopper (locked cart, checkout in progress). */
  | 'conflict'
  /** A field or a scanned value is not valid. */
  | 'invalid-input'
  /** Not signed in, or not allowed. */
  | 'auth'
  /** The OS or the browser denied a capability (today, the camera). */
  | 'permission'
  /** An unexpected exception: a bug, never an expected failure. */
  | 'bug';

export const ERROR_KINDS: readonly ErrorKind[] = [
  'offline',
  'unavailable',
  'rate-limited',
  'expired-visit',
  'visit-paid',
  'not-found',
  'conflict',
  'invalid-input',
  'auth',
  'permission',
  'bug',
];

/** Where the failure came from. Used for diagnostics, never shown as the message. */
export type ErrorSource = 'api' | 'camera' | 'exception' | 'app';

/**
 * A failure the app can present. Expected failures travel as `Result` values (AGENTS.md §3) and
 * are turned into an `AppError` only where they reach the UI; `bug` is for exceptions.
 */
export interface AppError {
  readonly kind: ErrorKind;
  /** Stable identifier: an API code, or a client code such as `camera-denied`. */
  readonly code: string;
  readonly source: ErrorSource;
  /** HTTP status when there was a response; `0` when the request never reached the server. */
  readonly status: number;
  readonly retryable: boolean;
  /** `x-request-id` of the failed request: the handle support searches the API logs with (#171). */
  readonly requestId: string | null;
  /** `Retry-After` of a `429`, in whole seconds, so the copy can say the real wait. */
  readonly retryAfterSeconds: number | null;
  /** Developer context for logs only. Never rendered and never copied into the diagnostics. */
  readonly detail?: string;
}

/** Response metadata a failure inherits from the `ApiResult` it came from (#171). */
export interface ApiErrorMeta {
  readonly requestId?: string | null;
  readonly retryAfterSeconds?: number | null;
}

/**
 * Every API code mapped to a kind. A new code in `packages/contracts` fails the typecheck here
 * until someone decides how the shopper should see it (a Record, not a default branch).
 */
const KIND_BY_API_CODE: Record<ApiErrorCode, ErrorKind> = {
  'validation-failed': 'invalid-input',
  'not-found': 'not-found',
  'store-not-found': 'not-found',
  'session-not-found': 'expired-visit',
  'session-expired': 'expired-visit',
  'visit-completed': 'visit-paid',
  'product-not-found': 'not-found',
  'invalid-barcode': 'invalid-input',
  'product-from-another-store': 'not-found',
  'cart-locked': 'conflict',
  'empty-cart': 'conflict',
  'line-not-found': 'conflict',
  'checkout-not-found': 'not-found',
  'checkout-in-progress': 'conflict',
  'store-not-connected': 'unavailable',
  'payment-provider-unavailable': 'unavailable',
  'payment-rejected': 'unavailable',
  'receipt-not-found': 'not-found',
  'receipt-not-ready': 'conflict',
  // The exit window ended while the receipt screen was open. The screen has its own `expired`
  // state with the receipt summary, so this kind is only the fallback if one ever shows it.
  'receipt-expired': 'conflict',
  'invalid-webhook': 'bug',
  'invalid-credentials': 'auth',
  'entry-code-taken': 'invalid-input',
  'email-taken': 'invalid-input',
  // #336: a seller creating a reviewer with a taken email; no PWA screen uses it yet.
  'email-in-use': 'conflict',
  // A store-scoped staff read omitted its store with several assigned; a client bug.
  'store-required': 'invalid-input',
  'invalid-entry-code': 'invalid-input',
  unauthorized: 'auth',
  forbidden: 'auth',
  'rate-limited': 'rate-limited',
  'identity-provider-unavailable': 'unavailable',
  // A password account owns the verified Google email: the merchant signs in with that password.
  'account-requires-password': 'conflict',
  // Invoicing (#122, #139): the merchant fixes the profile or the certificate, or the PAC is down.
  'invoicing-unavailable': 'unavailable',
  'invoicing-not-configured': 'unavailable',
  'invoicing-time-zone-locked': 'conflict',
  'invoicing-issuer-rejected': 'invalid-input',
  'certificate-invalid': 'invalid-input',
  'certificate-rfc-mismatch': 'invalid-input',
  'certificate-expired': 'invalid-input',
  'certificate-revoked': 'invalid-input',
  'payload-too-large': 'invalid-input',
  'internal-error': 'bug',
  'network-unavailable': 'offline',
  'invalid-response': 'bug',
};

/**
 * Codes worth retrying as-is. The kind gives the default; a few codes need an explicit override
 * (a rejected CoDi request is worth sending again, a locked cart is not).
 */
const RETRYABLE_CODES: ReadonlySet<string> = new Set([
  'network-unavailable',
  'internal-error',
  'invalid-response',
  'payment-provider-unavailable',
  'payment-rejected',
  'receipt-not-ready',
  'rate-limited',
  // The PAC is an external provider: the same request can succeed when it is back.
  'invoicing-unavailable',
]);

/** A code the API could answer: a contract code, a transport failure or a broken payload. */
export function apiError(code: ApiErrorCode, status = 0, meta: ApiErrorMeta = {}): AppError {
  return {
    kind: KIND_BY_API_CODE[code],
    code,
    source: 'api',
    status,
    retryable: RETRYABLE_CODES.has(code),
    requestId: meta.requestId ?? null,
    retryAfterSeconds: meta.retryAfterSeconds ?? null,
  };
}

/** What the camera refused to do, as the ports report it (`CameraState` without starting/live). */
export type CameraProblem = 'denied' | 'unsupported' | 'unavailable';

const CAMERA_PROBLEMS: Record<CameraProblem, AppError> = {
  // Only the shopper can fix a permission, in the OS settings: retrying the prompt is futile.
  denied: {
    kind: 'permission',
    code: 'camera-denied',
    source: 'camera',
    status: 0,
    retryable: false,
    requestId: null,
    retryAfterSeconds: null,
  },
  // No camera or no support: another device is the way out, so no auto-retry either.
  unsupported: {
    kind: 'unavailable',
    code: 'camera-unsupported',
    source: 'camera',
    status: 0,
    retryable: false,
    requestId: null,
    retryAfterSeconds: null,
  },
  // Another app may hold the camera: trying again is exactly what the copy suggests.
  unavailable: {
    kind: 'unavailable',
    code: 'camera-unavailable',
    source: 'camera',
    status: 0,
    retryable: true,
    requestId: null,
    retryAfterSeconds: null,
  },
};

export function cameraError(problem: CameraProblem): AppError {
  return CAMERA_PROBLEMS[problem];
}

/** A failure that is not an API code: shell wiring, a screen that cannot load, a bug. */
export interface AppErrorInput {
  readonly kind: ErrorKind;
  readonly code: string;
  readonly source?: ErrorSource;
  readonly status?: number;
  readonly retryable?: boolean;
  readonly requestId?: string | null;
  readonly retryAfterSeconds?: number | null;
  readonly detail?: string;
}

export function appError({
  kind,
  code,
  source = 'app',
  status = 0,
  retryable = false,
  requestId = null,
  retryAfterSeconds = null,
  detail,
}: AppErrorInput): AppError {
  return {
    kind,
    code,
    source,
    status,
    retryable,
    requestId,
    retryAfterSeconds,
    ...(detail === undefined ? {} : { detail }),
  };
}

/** Keeps the developer detail short: it is for a log line, not for a report. */
const DETAIL_LIMIT = 240;

/** An exception that escaped every expected-failure path: a bug in the app. */
export function unexpectedError(thrown?: unknown): AppError {
  const detail =
    thrown instanceof Error
      ? `${thrown.name}: ${thrown.message}`
      : thrown === undefined
        ? undefined
        : String(thrown);
  return appError({
    kind: 'bug',
    code: 'unexpected',
    source: 'exception',
    retryable: true,
    ...(detail === undefined ? {} : { detail: detail.slice(0, DETAIL_LIMIT) }),
  });
}

/** Normalises anything thrown (or already normalised) into an `AppError`. */
export function errorFromThrown(thrown: unknown): AppError {
  return isAppError(thrown) ? thrown : unexpectedError(thrown);
}

export function isAppError(value: unknown): value is AppError {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<AppError>;
  return (
    typeof candidate.kind === 'string' &&
    typeof candidate.code === 'string' &&
    typeof candidate.retryable === 'boolean'
  );
}
