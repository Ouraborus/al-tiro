import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import express, { type ErrorRequestHandler, type Express, type Request, type Router } from 'express';
import type { Logger } from '../../application/ports/logger.js';
import { healthRoutes, type HealthRoutesDependencies } from './health-routes.js';
import { sendError } from './http-support.js';

export interface HttpAppDependencies extends HealthRoutesDependencies {
  readonly logger: Logger;
  /** Routers that need the raw body (webhooks). Mounted before the JSON parser. */
  readonly rawRouters?: readonly Router[];
  /** JSON API routers. */
  readonly routers?: readonly Router[];
  /** Allowed browser origins for the PWA (CORS). */
  readonly allowedOrigins?: readonly string[];
  /** Built PWA to serve from the same origin, so the demo is one URL and needs no CORS. */
  readonly pwa?: { readonly distPath: string };
}

/** Runs `fn` with the request id in the logger's context, when the logger supports it. */
function withRequestId<T>(logger: Logger, requestId: string, fn: () => T): T {
  return logger.withContext ? logger.withContext({ requestId }, fn) : fn();
}

/** A client-supplied id is honoured only in this shape, so nothing uncontrolled reaches logs. */
const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

function requestIdFor(req: Request): string {
  const incoming = req.get('x-request-id')?.trim();
  return incoming !== undefined && REQUEST_ID.test(incoming) ? incoming : randomUUID();
}

/**
 * Content-Security-Policy sent with every response: API JSON, the PWA shell, static assets and the
 * SPA fallback (#179). The PWA loads its own code, fonts and icons from this origin, so
 * `default-src 'self'` is the baseline. Every allowance is deliberate and the PWA journeys are
 * checked for zero `securitypolicyviolation` events in `e2e/security-headers.spec.ts`:
 *
 * - `script-src 'self'` — the Vite bundle, the service worker and the lazily imported feature
 *   chunks. No inline scripts exist in the built `index.html`.
 * - `https://accounts.google.com` — Google Identity Services, the only third-party script (merchant
 *   sign-in, ADR-0012; `google-sign-in.ts` loads it on demand).
 * - `'wasm-unsafe-eval'` — the ZXing WebAssembly fallback of the barcode scanner, used on phones
 *   without the native `BarcodeDetector`. Chrome refuses to compile WebAssembly without it. It
 *   does NOT allow `eval`/`new Function`: plain `'unsafe-eval'` stays out.
 * - `connect-src` — same-origin API and SSE, plus Google's documented GIS endpoints
 *   (https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid#content_security_policy).
 * - `img-src 'self' data:` — every icon is a CSS mask over an inline SVG data URI (`icons.css`);
 *   no remote images are needed.
 * - `font-src 'self'` — both variable fonts are bundled with @fontsource, never fetched from a CDN.
 * - `style-src 'self'` — every stylesheet is a built asset. `https://accounts.google.com/gsi/style`
 *   is the stylesheet GIS injects (documented by Google). `'unsafe-inline'` is NOT needed: the PWA
 *   has no inline `<style>`/`style=` markup and CSSOM writes (`element.style.setProperty`) are not
 *   governed by `style-src`.
 * - `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`, `object-src 'none'` —
 *   defence in depth against base-tag injection, form hijacking and clickjacking.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' https://accounts.google.com",
  "style-src 'self' https://accounts.google.com/gsi/style",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https://accounts.google.com https://*.googleapis.com",
  'frame-src https://accounts.google.com',
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

/** The shopper scanner and the staff QR reader are the only sensitive device permissions. */
const PERMISSIONS_POLICY = 'camera=(self), geolocation=(), microphone=()';

/**
 * Only sent when the request arrived over HTTPS (`trust proxy` makes `req.secure` read
 * `x-forwarded-proto`); a plain-HTTP dev server must not advertise HSTS for its own origin.
 */
const STRICT_TRANSPORT_SECURITY = 'max-age=31536000; includeSubDomains';

/** Builds the Express app from already-wired routers. Contains no wiring of its own. */
export function createHttpApp(deps: HttpAppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // One id per request, before anything can answer (#171). It reaches the client in
  // `x-request-id`, the error body and every log line the request writes; support starts from it.
  app.use((req, res, next) => {
    const requestId = requestIdFor(req);
    res.locals['requestId'] = requestId;
    res.set('x-request-id', requestId);
    if (!req.path.startsWith('/v1/')) return next();
    const startedAt = Date.now();
    res.on('finish', () => {
      withRequestId(deps.logger, requestId, () => {
        deps.logger.info('request', {
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
        });
      });
    });
    withRequestId(deps.logger, requestId, next);
  });

  // Security headers for every response, before any router can answer (#179). Static files and
  // the SPA fallback inherit them because this middleware runs before the PWA is mounted.
  app.use((req, res, next) => {
    res.set('content-security-policy', CONTENT_SECURITY_POLICY);
    res.set('referrer-policy', 'no-referrer');
    res.set('permissions-policy', PERMISSIONS_POLICY);
    res.set('cross-origin-opener-policy', 'same-origin');
    res.set('x-content-type-options', 'nosniff');
    if (req.secure) res.set('strict-transport-security', STRICT_TRANSPORT_SECURITY);
    next();
  });

  app.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin && deps.allowedOrigins?.includes(origin)) {
      res.set('access-control-allow-origin', origin);
      res.set('vary', 'Origin');
      res.set('access-control-allow-headers', 'content-type, authorization');
      res.set('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE');
      if (req.method === 'OPTIONS') return void res.status(204).end();
    }
    next();
  });

  app.use(healthRoutes(deps));
  for (const router of deps.rawRouters ?? []) app.use(router);
  app.use(express.json({ limit: '32kb' }));
  for (const router of deps.routers ?? []) app.use(router);

  if (deps.pwa) mountPwa(app, deps.pwa.distPath);

  app.use((_req, res) => sendError(res, 'not-found'));

  // Express recognises error handlers by their four parameters, so `_next` must stay.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const onError: ErrorRequestHandler = (error: unknown, req, res, _next) => {
    if (
      typeof error === 'object' &&
      error !== null &&
      'type' in error &&
      error.type === 'entity.parse.failed'
    ) {
      return sendError(res, 'validation-failed', 'Malformed JSON body');
    }
    if (typeof error === 'object' && error !== null && 'type' in error && error.type === 'entity.too.large') {
      return sendError(res, 'payload-too-large', 'Request body is too large');
    }
    deps.logger.error('unhandled error', {
      requestId: res.locals['requestId'],
      method: req.method,
      path: req.path,
      error: error instanceof Error ? error.message : String(error),
    });
    if (!res.headersSent) sendError(res, 'internal-error');
  };
  app.use(onError);
  return app;
}

/**
 * Serves the built PWA and falls back to `index.html` for client-side routes. Own API paths
 * keep answering JSON, so a typo in `/v1/...` never returns the app shell.
 */
function mountPwa(app: Express, distPath: string): void {
  const root = resolve(distPath);
  app.use(
    express.static(root, {
      index: false,
      setHeaders: (res, filePath) => {
        res.setHeader(
          'cache-control',
          /[\\/]assets[\\/]/.test(filePath) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/v1/') || req.path === '/health') return next();
    if (!req.accepts('html')) return next();
    res.setHeader('cache-control', 'no-cache');
    // Resolve against `root` instead of sending the absolute path: `send` treats a dot segment in
    // an absolute path as a dotfile request (404), which breaks a checkout under `.agents/`.
    res.sendFile('index.html', { root });
  });
}
