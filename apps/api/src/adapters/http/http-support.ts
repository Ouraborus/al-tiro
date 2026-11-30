import { statusForError, type Endpoint, type ErrorCode, type ErrorDto } from '@al-tiro/contracts';
import { sessionId, type SessionId } from '@al-tiro/domain';
import type { Request, Response } from 'express';
import type * as z from 'zod/mini';

const DEVELOPER_MESSAGES: Partial<Record<ErrorCode, string>> = {
  'validation-failed': 'Request body does not match the contract',
  'session-not-found': 'Unknown session',
  'not-found': 'No such endpoint',
  'internal-error': 'Unexpected error',
};

/** Sends the contract's error shape with the contract's status code. */
export function sendError(res: Response, code: ErrorCode, message?: string): void {
  const body: ErrorDto = { error: { code, message: message ?? DEVELOPER_MESSAGES[code] ?? code } };
  res.status(statusForError(code)).json(body);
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

/** Reads `:sessionId`; malformed ids are reported exactly like unknown ones. */
export function sessionParam(req: Request, res: Response): SessionId | null {
  try {
    return sessionId(String(req.params['sessionId']));
  } catch {
    sendError(res, 'session-not-found');
    return null;
  }
}
