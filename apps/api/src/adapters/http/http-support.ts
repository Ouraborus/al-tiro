import {
  MERCHANT_CSRF_HEADER,
  MERCHANT_CSRF_HEADER_VALUE,
  MERCHANT_SESSION_COOKIE,
  statusForError,
  type Endpoint,
  type ErrorCode,
  type ErrorDto,
} from '@al-tiro/contracts';
import { sessionId, storeId, type Merchant, type SessionId, type StoreId } from '@al-tiro/domain';
import type { Request, Response } from 'express';
import type * as z from 'zod/mini';
import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';

const DEVELOPER_MESSAGES: Partial<Record<ErrorCode, string>> = {
  'validation-failed': 'Request body does not match the contract',
  'session-not-found': 'Unknown session',
  'not-found': 'No such endpoint',
  'internal-error': 'Unexpected error',
  unauthorized: 'Missing, invalid or expired credential',
};

/** The request id the middleware attached, if any (#171): the key support searches logs with. */
function requestIdOf(res: Response): string | undefined {
  const locals: unknown = res.locals;
  if (typeof locals !== 'object' || locals === null) return undefined;
  const value = (locals as { requestId?: unknown }).requestId;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Sends the contract's error shape with the contract's status code. When the request-id middleware
 * ran, the body repeats `requestId` so a client can show and copy it, and the response header
 * carries it too.
 */
export function sendError(res: Response, code: ErrorCode, message?: string): void {
  const requestId = requestIdOf(res);
  const body: ErrorDto = {
    error: {
      code,
      message: message ?? DEVELOPER_MESSAGES[code] ?? code,
      ...(requestId === undefined ? {} : { requestId }),
    },
  };
  res.status(statusForError(code)).json(body);
}

/**
 * A blocked authentication attempt: `429` with the contract's `rate-limited` code and a
 * `Retry-After` header in whole seconds. The body is identical for a known and an unknown
 * account, so a blocked answer never reveals whether the account exists (#110).
 */
export function sendRateLimited(res: Response, retryAfterSeconds: number): void {
  res.set('retry-after', String(retryAfterSeconds));
  sendError(res, 'rate-limited', 'Too many attempts; wait and try again');
}

/** Express path for a contract endpoint: `/v1/sessions/{sessionId}` → `/v1/sessions/:sessionId`. */
export const route = (endpoint: Endpoint): string => endpoint.path.replace(/\{(\w+)\}/g, ':$1');

/** Validates a JSON body against a contract schema; sends `validation-failed` when it does not match. */
export function body<T>(schema: z.ZodMiniType<T>, req: Request, res: Response): T | null {
  const parsed = schema.safeParse(req.body);
  if (parsed.success) return parsed.data;
  sendError(
    res,
    'validation-failed',
    parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
  );
  return null;
}

/**
 * Validates the query string against a contract schema; sends `validation-failed` when it does
 * not match. Express gives every value as a string (or an array when repeated), which is exactly
 * what the schemas document in OpenAPI.
 */
export function query<T>(schema: z.ZodMiniType<T>, req: Request, res: Response): T | null {
  const parsed = schema.safeParse(req.query);
  if (parsed.success) return parsed.data;
  sendError(
    res,
    'validation-failed',
    parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
  );
  return null;
}

/** Reads `:sessionId`; malformed ids are reported exactly like unknown ones. */
export function sessionParam(req: Request, res: Response): SessionId | null {
  try {
    return sessionId(String(req.params['sessionId']));
  } catch {
    sendError(res, 'session-not-found');
    return null;
  }
}

/** Reads `:storeId`; malformed ids are reported exactly like unknown ones (no existence leak). */
export function storeParam(req: Request, res: Response): StoreId | null {
  try {
    return storeId(String(req.params['storeId']));
  } catch {
    sendError(res, 'store-not-found');
    return null;
  }
}

/** The bearer credential of an `Authorization: Bearer <token>` header, or `null`. */
export function bearer(req: Request): string | null {
  const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') ?? '');
  return match?.[1]?.trim() ?? null;
}

/** Where a merchant credential came from: the transport matters for CSRF, not for identity. */
export type MerchantCredentialSource = 'bearer' | 'cookie';

export interface MerchantCredential {
  readonly token: string;
  /** `bearer` for `Authorization` (API clients, tests, the MCP server); `cookie` for a browser. */
  readonly source: MerchantCredentialSource;
}

/** Methods that cannot change server state, so a cookie-authenticated one needs no CSRF header. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The session cookie: host-only (no `Domain`), scoped to the whole API origin. */
const COOKIE_PATH = '/';

/**
 * Parses the `Cookie` request header into name → value. A deliberately tiny local parser (no
 * dependency): it tolerates extra spaces, ignores fragments without `=`, keeps the first value of
 * a repeated name, and never logs anything it reads.
 */
function requestCookies(req: Request): Map<string, string> {
  const cookies = new Map<string, string>();
  const header = req.get('cookie');
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    if (name.length === 0 || cookies.has(name)) continue;
    cookies.set(name, part.slice(separator + 1).trim());
  }
  return cookies;
}

/**
 * The merchant credential of a request: the explicit bearer header wins over the cookie, so an
 * API client keeps full control of the identity it presents. The cookie is the browser transport
 * of the very same opaque token (ADR-0011); `null` when neither is present.
 */
export function merchantCredential(req: Request): MerchantCredential | null {
  const token = bearer(req);
  if (token) return { token, source: 'bearer' };
  const cookie = requestCookies(req).get(MERCHANT_SESSION_COOKIE);
  if (cookie) return { token: cookie, source: 'cookie' };
  return null;
}

/** Whole seconds until `expiresAt`, never negative (an already-expired session is cleared). */
function secondsLeft(expiresAt: Date, now: Date): number {
  return Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 1_000));
}

/** Serialises the merchant session cookie with the attributes of ADR-0011. */
function merchantSessionCookie(req: Request, value: string, maxAgeSeconds: number): string {
  const attributes = [
    `${MERCHANT_SESSION_COOKIE}=${value}`,
    'HttpOnly',
    'SameSite=Lax',
    `Path=${COOKIE_PATH}`,
    `Max-Age=${maxAgeSeconds}`,
  ];
  // Render terminates TLS in front of the API (`trust proxy`), so `req.secure` is the client
  // protocol. `Secure` is added there and only there: dev and E2E talk http through the Vite
  // proxy, where a `Secure` cookie would never be stored by the browser.
  if (req.secure) attributes.push('Secure');
  return attributes.join('; ');
}

/**
 * Sets the browser transport of the merchant session: an HttpOnly cookie holding the same opaque
 * token the JSON body returns. JavaScript cannot read it, so an XSS cannot exfiltrate the
 * credential; the server-side session remains the source of truth and stays revocable.
 */
export function setMerchantSessionCookie(
  req: Request,
  res: Response,
  token: string,
  expiresAt: Date,
  now: Date,
): void {
  res.append('set-cookie', merchantSessionCookie(req, token, secondsLeft(expiresAt, now)));
}

/** Clears the merchant session cookie (`Max-Age=0`), keeping the same transport attributes. */
export function clearMerchantSessionCookie(req: Request, res: Response): void {
  res.append('set-cookie', merchantSessionCookie(req, '', 0));
}

/**
 * CSRF defence in depth for the browser transport (ADR-0011). `SameSite=Lax` already blocks the
 * cookie on cross-site POSTs; this additionally requires a custom header on every cookie-sourced
 * mutation, which a cross-site form cannot set. Bearer requests are exempt (no ambient
 * credential), and `GET`/`HEAD`/`OPTIONS` are never state-changing.
 *
 * Answers `403 forbidden` and returns `false` when the header is missing or wrong, so the caller
 * returns before any use case runs.
 */
export function enforceMerchantCsrf(req: Request, res: Response, source: MerchantCredentialSource): boolean {
  if (source !== 'cookie' || SAFE_METHODS.has(req.method.toUpperCase())) return true;
  const provided = req.get(MERCHANT_CSRF_HEADER)?.trim();
  if (provided === MERCHANT_CSRF_HEADER_VALUE) return true;
  sendError(res, 'forbidden', 'Missing or invalid CSRF header for a cookie-authenticated mutation');
  return false;
}

/**
 * Authenticates the merchant credential of a merchant route: cookie or bearer, with the CSRF
 * header enforced for cookie-sourced mutations. Every failure (missing credential, invalid or
 * expired session, missing CSRF header) answers the contract error and returns `null`.
 */
export async function merchantIdentity(
  req: Request,
  res: Response,
  auth: MerchantAuthenticator,
): Promise<Merchant | null> {
  const credential = merchantCredential(req);
  if (!credential) {
    sendError(res, 'unauthorized', 'Missing, invalid or expired merchant session');
    return null;
  }
  // Checked before the session lookup, so a forged cross-site mutation never touches the database.
  if (!enforceMerchantCsrf(req, res, credential.source)) return null;
  const merchant = await auth.authenticate(credential.token);
  if (!merchant) {
    sendError(res, 'unauthorized', 'Missing, invalid or expired merchant session');
    return null;
  }
  return merchant;
}

/**
 * A signed-in **seller**: the role that owns and manages stores. A buyer, reviewer or admin
 * session answers `403 forbidden` instead of silently running a use case written for a tenant
 * owner (ADR-0020). The role is re-read from the stored account on every request, never trusted
 * from a header or the PWA.
 */
export async function sellerIdentity(
  req: Request,
  res: Response,
  auth: MerchantAuthenticator,
): Promise<Merchant | null> {
  const account = await merchantIdentity(req, res, auth);
  if (!account) return null;
  if (account.role !== 'seller') {
    sendError(res, 'forbidden', 'This action requires a seller account');
    return null;
  }
  return account;
}

/** A signed-in **admin**: read-only platform access (ADR-0020). */
export async function adminIdentity(
  req: Request,
  res: Response,
  auth: MerchantAuthenticator,
): Promise<Merchant | null> {
  const account = await merchantIdentity(req, res, auth);
  if (!account) return null;
  if (account.role !== 'admin') {
    sendError(res, 'forbidden', 'This action requires an admin account');
    return null;
  }
  return account;
}

/**
 * The exact webhook URL the merchant pastes into pey for this store. pey ties the URL to the
 * API key, so it has to be the deployment's public URL as seen by this request (TLS terminated
 * in front of the API, `trust proxy`).
 */
export function webhookUrlFor(req: Request, id: StoreId): string {
  const host = req.get('host') ?? 'localhost';
  return `${req.protocol}://${host}/v1/webhooks/payments/${encodeURIComponent(id)}`;
}
