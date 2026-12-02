import { Router } from 'express';
import type { Clock } from '../../application/ports/clock.js';
import type { WebhookSecretStatus } from '../../application/services/webhook-secret.js';

export interface HealthRoutesDependencies {
  readonly clock: Clock;
  /** Adapter family in use (fake | sandbox | production), reported for diagnostics. */
  readonly adapters: string;
  /** Webhook secret state; `null` when no provider is wired (fake adapters). Never the secret. */
  readonly webhook?: WebhookSecretStatus | null;
}

/**
 * Liveness endpoint used by the deploy platform and uptime monitors. It also reports the
 * webhook secret *state*: a placeholder secret silently rejects every real payment webhook, and
 * that failure is invisible from the outside otherwise.
 */
export function healthRoutes({ clock, adapters, webhook = null }: HealthRoutesDependencies): Router {
  const router = Router();
  router.get('/health', (_req, res) => {
    res.set('cache-control', 'no-store').json({
      status: 'ok',
      service: 'al-tiro-api',
      adapters,
      webhook,
      time: clock.now().toISOString(),
    });
  });
  return router;
}
