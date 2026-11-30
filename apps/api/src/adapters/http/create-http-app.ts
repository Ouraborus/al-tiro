import express, { type Express } from 'express';
import { healthRoutes, type HealthRoutesDependencies } from './health-routes.js';

export type HttpAppDependencies = HealthRoutesDependencies;

/** Builds the Express app from already-wired dependencies. Contains no wiring of its own. */
export function createHttpApp(deps: HttpAppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(healthRoutes(deps));
  return app;
}
