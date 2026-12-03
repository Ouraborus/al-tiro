import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import type { Logger } from '../../application/ports/logger.js';

/**
 * Request observability (#187): one structured line per request with the request id from #171,
 * the HTTP method, the **route pattern** (never the raw path, so session ids and query strings
 * never reach the logs), the status, the duration and the adapter family in use.
 *
 * It also installs the request id itself (response header, `res.locals`, and the logger's
 * `AsyncLocalStorage` context), so every line the request writes — webhook routing, provider
 * failures, the error handler — can be correlated with the browser's support report.
 *
 * No bodies, headers or personal data are read or logged.
 */

/** A client-supplied id is honoured only in this shape, so nothing uncontrolled reaches logs. */
const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

/** Label for a request that matched no route (a typo under `/v1`), without echoing the path. */
export const UNMATCHED_ROUTE = '<unmatched>';
/** Label for the PWA shell, static assets and non-API paths: no route pattern applies. */
export const STATIC_ROUTE = '<static>';

function requestIdFor(req: Request): string {
  const incoming = req.get('x-request-id')?.trim();
  return incoming !== undefined && REQUEST_ID.test(incoming) ? incoming : randomUUID();
}

/**
 * The matched Express route pattern (`/v1/sessions/:sessionId/cart`), normalized so no raw id or
 * query string can be logged. Routes are mounted at the app root, so `baseUrl` is normally empty.
 */
export function requestRoute(req: Request): string {
  const route: unknown = req.route;
  if (typeof route === 'object' && route !== null && 'path' in route) {
    const pattern = (route as { path: unknown }).path;
    if (typeof pattern === 'string') return `${req.baseUrl}${pattern}`;
  }
  return req.path.startsWith('/v1/') ? UNMATCHED_ROUTE : STATIC_ROUTE;
}

/** Runs `fn` with the request id in the logger's context, when the logger supports it. */
function withRequestId<T>(logger: Logger, requestId: string, fn: () => T): T {
  return logger.withContext ? logger.withContext({ requestId }, fn) : fn();
}

export interface RequestObservabilityDependencies {
  readonly logger: Logger;
  /** Adapter family in use (fake | sandbox | production), repeated on every line for filtering. */
  readonly adapters: string;
}

export function requestObservability(deps: RequestObservabilityDependencies): RequestHandler {
  return (req, res, next) => {
    const requestId = requestIdFor(req);
    res.locals['requestId'] = requestId;
    res.set('x-request-id', requestId);
    const startedAt = Date.now();
    let logged = false;
    const log = (aborted: boolean): void => {
      if (logged) return;
      logged = true;
      withRequestId(deps.logger, requestId, () => {
        deps.logger.info('request', {
          method: req.method,
          route: requestRoute(req),
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
          adapters: deps.adapters,
          ...(aborted ? { aborted: true } : {}),
        });
      });
    };
    res.on('finish', () => log(false));
    // A client that drops the connection (a phone leaving the store) still produces its line.
    res.on('close', () => {
      if (!res.writableFinished) log(true);
    });
    withRequestId(deps.logger, requestId, next);
  };
}
