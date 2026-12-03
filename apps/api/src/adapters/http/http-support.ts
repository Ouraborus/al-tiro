import { statusForError, type Endpoint, type ErrorCode, type ErrorDto } from '@al-tiro/contracts';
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

/** Sends the contract's error shape with the contract's status code. */
export function sendError(res: Response, code: ErrorCode, message?: string): void {
  const body: ErrorDto = { error: { code, message: message ?? DEVELOPER_MESSAGES[code] ?? code } };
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

/**
 * Authenticates the merchant bearer of a merchant route. Every failure (missing header, unknown
 * token, expired session) answers the same `unauthorized`, and a malformed token never reaches
 * the route.
 */
export async function merchantIdentity(
  req: Request,
  res: Response,
  auth: MerchantAuthenticator,
): Promise<Merchant | null> {
  const credential = bearer(req);
  const merchant = credential ? await auth.authenticate(credential) : null;
  if (!merchant) {
    sendError(res, 'unauthorized', 'Missing, invalid or expired merchant session');
    return null;
  }
  return merchant;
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
