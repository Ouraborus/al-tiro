import express, { type ErrorRequestHandler, type Express, type Router } from 'express';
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
}

/** Builds the Express app from already-wired routers. Contains no wiring of its own. */
export function createHttpApp(deps: HttpAppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.set('x-content-type-options', 'nosniff');
    const origin = req.get('origin');
    if (origin && deps.allowedOrigins?.includes(origin)) {
      res.set('access-control-allow-origin', origin);
      res.set('vary', 'Origin');
      res.set('access-control-allow-headers', 'content-type, authorization');
      res.set('access-control-allow-methods', 'GET, POST, PATCH, DELETE');
      if (req.method === 'OPTIONS') return void res.status(204).end();
    }
    next();
  });

  app.use(healthRoutes(deps));
  for (const router of deps.rawRouters ?? []) app.use(router);
  app.use(express.json({ limit: '32kb' }));
  for (const router of deps.routers ?? []) app.use(router);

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
    deps.logger.error('unhandled error', {
      method: req.method,
      path: req.path,
      error: error instanceof Error ? error.message : String(error),
    });
    if (!res.headersSent) sendError(res, 'internal-error');
  };
  app.use(onError);
  return app;
}
