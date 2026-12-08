import { Router } from 'express';
import type { Clock } from '../../application/ports/clock.js';
import type { JobRunReport } from '../../application/ports/job-run-registry.js';
import { zeroOperationCounts, type OperationCounts } from '../../application/ports/operation-counters.js';
import type { WebhookSecretStatus } from '../../application/services/webhook-secret.js';

export interface HealthRoutesDependencies {
  readonly clock: Clock;
  /** Adapter family in use (fake | sandbox | production), reported for diagnostics. */
  readonly adapters: string;
  /**
   * Commit SHA the running build came from (`BUILD_SHA`, else Render's `RENDER_GIT_COMMIT`, else
   * `unknown` locally). Lets a report or a deploy be tied to a behaviour change (#187).
   */
  readonly build?: string;
  /**
   * This process's instance id (#221). It is also the owner id the scheduled jobs use for their
   * `JobLease`, so `/health` says which process ran (or skipped) each tick.
   */
  readonly instanceId?: string | null;
  /** When this process composed its dependencies; the deploy started serving shortly after. */
  readonly startedAt?: Date | null;
  /** Money-path counters (#187): counts only, never row contents or personal data. */
  readonly counters?: () => OperationCounts;
  /**
   * The last tick of every scheduled job (#221). Ids, outcome, timings and one short message only;
   * never inputs, store or shopper data, credentials or stack traces. `[]` before the first tick.
   */
  readonly jobs?: () => readonly JobRunReport[];
  /** Webhook secret state; `null` when no provider is wired (fake adapters). Never the secret. */
  readonly webhook?: WebhookSecretStatus | null;
  /**
   * Where the data lives. `memory` loses stores, secrets and receipts on restart; `file` is the
   * persistent disk. Reported so a deploy that forgot `DATABASE_PATH` is visible from outside.
   */
  readonly database?: 'memory' | 'file';
  /**
   * Whether merchant credentials can be stored encrypted at rest. `memory` means
   * `SECRETS_MASTER_KEY` is missing, so per-store credentials would not survive a restart; it is
   * only reachable in fake/sandbox mode, because production refuses to boot without the key (#177).
   */
  readonly secrets?: 'encrypted' | 'memory';
  /**
   * How many checkouts are waiting for a human to reconcile a rejected settlement (#180).
   * A counter feeds alerting; `/health` never lists the payments and never carries PII.
   */
  readonly needsReview?: () => Promise<number>;
}

/**
 * Liveness endpoint used by the deploy platform and uptime monitors. It also reports the
 * webhook secret *state*: a placeholder secret silently rejects every real payment webhook, and
 * that failure is invisible from the outside otherwise.
 */
export function healthRoutes({
  clock,
  adapters,
  build = 'unknown',
  instanceId = null,
  startedAt = null,
  counters = zeroOperationCounts,
  jobs = () => [],
  webhook = null,
  database = 'memory',
  secrets = 'memory',
  needsReview,
}: HealthRoutesDependencies): Router {
  const router = Router();
  router.get('/health', async (_req, res) => {
    res.set('cache-control', 'no-store').json({
      status: 'ok',
      service: 'al-tiro-api',
      build,
      instanceId,
      adapters,
      webhook,
      database,
      secrets,
      payments: { needsReview: needsReview === undefined ? 0 : await needsReview() },
      startedAt: startedAt?.toISOString() ?? null,
      counters: counters(),
      jobs: jobs().map(jobRun),
      time: clock.now().toISOString(),
    });
  });
  return router;
}

/** One job run as JSON: the shared record with its instants serialized. */
function jobRun(run: JobRunReport): Readonly<Record<string, unknown>> {
  return {
    job: run.job,
    outcome: run.outcome,
    instanceId: run.instanceId,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt.toISOString(),
    durationMs: run.durationMs,
    detail: run.detail,
  };
}
