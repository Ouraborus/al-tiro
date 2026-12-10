import { extname, resolve } from 'node:path';
import compression from 'compression';
import express, {
  type ErrorRequestHandler,
  type Express,
  type NextFunction,
  type Request,
  type Response,
  type Router,
} from 'express';
import type { Logger } from '../../application/ports/logger.js';
import { healthRoutes, type HealthRoutesDependencies } from './health-routes.js';
import { sendError } from './http-support.js';
import { requestObservability, requestRoute } from './observability.js';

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
  /**
   * `MEDIA_PATH` of a deployment that has media (#362): mounted as static `GET /media/*` with the
   * extension allowlist and Range support. Omitted when the deployment has no media directory.
   */
  readonly media?: { readonly rootPath: string };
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
 * - `style-src 'self' 'unsafe-inline'` — every app stylesheet is a built asset and the PWA has no
 *   inline `<style>`/`style=` markup of its own. `'unsafe-inline'` is for Google Identity Services:
 *   when its button iframe cannot render (Safari's third-party-frame restrictions, a blocked or
 *   slow provider), GIS falls back to an HTML button whose look and size come from an inline
 *   `<style>` block and inline `style=` attributes. Without the allowance that fallback renders as
 *   a 350 px logo with the label twice (#274, ADR-0018). `https://accounts.google.com/gsi/style`
 *   is the external GIS stylesheet Google documents. Inline scripts stay forbidden, and any
 *   nonce/hash added to `style-src` later (e.g. #263) would make `'unsafe-inline'` inert and break
 *   the fallback again.
 * - `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`, `object-src 'none'` —
 *   defence in depth against base-tag injection, form hijacking and clickjacking.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' https://accounts.google.com",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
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
 * Cross-origin requests carry the origin, never the path: the shopper token and the visit's routes
 * stay out of third-party logs. `no-referrer` is not usable here: Google Identity Services attests
 * the button iframe's parent origin through the Referer and answers 400 without one, which also
 * breaks its popup (#276, ADR-0019). The GIS script already asks for this value on its own tag; the
 * response header is what the iframes inherit.
 */
const REFERRER_POLICY = 'strict-origin-when-cross-origin';

/**
 * Cross-origin documents stay isolated, but the Google sign-in popup keeps `window.opener` and can
 * hand the ID token back. `same-origin` severs the opener, and FedCM is not available here
 * (`is_fedcm_supported=false`), so Google's documented `same-origin-allow-popups` is used (#276,
 * ADR-0019).
 */
const CROSS_ORIGIN_OPENER_POLICY = 'same-origin-allow-popups';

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

  // One id and one structured line per request (#171, #187), before anything can answer. The
  // line carries the route pattern, never the raw path: ids and query strings stay out of logs.
  app.use(requestObservability({ logger: deps.logger, adapters: deps.adapters }));

  // Security headers for every response, before any router can answer (#179). Static files and
  // the SPA fallback inherit them because this middleware runs before the PWA is mounted.
  app.use((req, res, next) => {
    res.set('content-security-policy', CONTENT_SECURITY_POLICY);
    res.set('referrer-policy', REFERRER_POLICY);
    res.set('permissions-policy', PERMISSIONS_POLICY);
    res.set('cross-origin-opener-policy', CROSS_ORIGIN_OPENER_POLICY);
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

  // Compression (#190): the PWA's HTML/JS/CSS and the JSON API are text and shrink about three
  // times on the wire, which is the dominant cost on a throttled phone. `compression` negotiates
  // gzip/brotli from `Accept-Encoding` and skips bodies under 1 KB (the default threshold).
  // Server-Sent Events must never be compressed: zlib buffers, so the live checkout updates would
  // stall until the stream ends. The SSE route already sets `Cache-Control: no-transform` (which
  // the middleware honours); the explicit type check keeps the guarantee if a future stream
  // forgets that header. Video is excluded too (#362): it is already compressed and a transformed
  // body would break Range seeking.
  app.use(compression({ filter: compressesResponse }));

  app.use(healthRoutes(deps));
  for (const router of deps.rawRouters ?? []) app.use(router);
  app.use(express.json({ limit: '32kb' }));
  for (const router of deps.routers ?? []) app.use(router);

  if (deps.media) app.use('/media', mediaRouter(deps.media.rootPath));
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
      route: requestRoute(req),
      error: error instanceof Error ? error.message : String(error),
    });
    if (!res.headersSent) sendError(res, 'internal-error');
  };
  app.use(onError);
  return app;
}

/**
 * The `compression` filter: text only. Server-Sent Events must stream (zlib would buffer them) and
 * video is already compressed — transforming it would also invalidate Range offsets (#362).
 */
export function compressesResponse(req: Request, res: Response): boolean {
  const type = res.getHeader('content-type');
  const contentType = Array.isArray(type) ? type.join(',') : String(type ?? '');
  if (contentType.startsWith('text/event-stream')) return false;
  if (contentType.startsWith('video/')) return false;
  return compression.filter(req, res);
}

/** The only file types `/media/*` serves (#362): videos, their posters and WebVTT captions. */
const MEDIA_EXTENSIONS: ReadonlySet<string> = new Set(['.mp4', '.webm', '.jpg', '.jpeg', '.webp', '.vtt']);

/**
 * Whether a `/media` request names a plain allowed file. Rejects dotfiles, disallowed extensions
 * and any `..`/`.` segment after decoding, so `express.static` never even sees an escape attempt.
 */
function isAllowedMediaPath(rawUrl: string): boolean {
  const pathname = rawUrl.split('?')[0] ?? '';
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return false;
  const segments = decoded.split('/');
  if (segments.some((segment) => segment === '..' || segment === '.')) return false;
  const name = segments[segments.length - 1] ?? '';
  if (name === '' || name.startsWith('.')) return false;
  return MEDIA_EXTENSIONS.has(extname(name).toLowerCase());
}

/**
 * `/media/*`: the landing media from `MEDIA_PATH`, same origin as the app (#362). The allowlist runs
 * before `express.static`; `fallthrough: false` hands every static error to the router, which
 * answers the contract's 404 — a missing file is not a 500 and never reaches the PWA shell.
 */
function mediaRouter(rootPath: string): Router {
  const root = resolve(rootPath);
  const router = express.Router();
  router.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (!isAllowedMediaPath(req.url)) return sendError(res, 'not-found');
    next();
  });
  router.use(
    express.static(root, {
      index: false,
      redirect: false,
      dotfiles: 'deny',
      fallthrough: false,
      setHeaders: (res) => res.setHeader('cache-control', 'public, max-age=86400'),
    }),
  );
  // Express recognises error handlers by their four parameters, so `_next` must stay.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  router.use((_error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (!res.headersSent) sendError(res, 'not-found');
  });
  return router;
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
