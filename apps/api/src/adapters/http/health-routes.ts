import { Router } from 'express';
import type { Clock } from '../../application/ports/clock.js';

export interface HealthRoutesDependencies {
  readonly clock: Clock;
  /** Adapter family in use (fake | sandbox | production), reported for diagnostics. */
  readonly adapters: string;
}

/** Liveness endpoint used by the deploy platform and uptime monitors. */
export function healthRoutes({ clock, adapters }: HealthRoutesDependencies): Router {
  const router = Router();
  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'al-tiro-api', adapters, time: clock.now().toISOString() });
  });
  return router;
}
