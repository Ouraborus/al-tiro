import { composeApp } from './composition-root.js';
import { loadConfig } from './config.js';
import { startRecurring, type RecurringTask, type RecurringTaskOptions } from './scheduler.js';
import { createShutdownHandler, installFatalHandlers } from './shutdown.js';

const RECONCILE_EVERY_MS = 15_000;
/**
 * Lease TTLs (#221, ADR-0017 phase 3). Each must outlive the job's longest expected run, so a
 * healthy instance never loses its lease mid-run, and stay short enough that a crashed instance
 * is replaced soon: one reconciliation sweep polls at most 50 checkouts, and the hourly
 * maintenance run is bounded by its retention batches, the 7-period invoice lookback and the
 * 3-outage circuit breaker. Both are far above their interval, so a takeover never doubles work.
 */
const RECONCILE_LEASE_MS = 60_000;
/** Retention, orphan refs and the suspension alert are cheap; once an hour is enough (#113-#115). */
const MAINTENANCE_EVERY_MS = 60 * 60_000;
const MAINTENANCE_LEASE_MS = 30 * 60_000;
/** How long `server.close` may wait for open connections before they are forced closed (#178). */
const SHUTDOWN_DEADLINE_MS = 5_000;

const config = loadConfig();
const { app, reconcile, maintenance, sseClients, logger, close, ready, repositories, instanceId, jobRuns } =
  composeApp(config);
await ready;

/**
 * A scheduled job with the process leases and the `/health` report (#221). Every job has a stable
 * name, this process's instance id as the lease owner and a TTL above its longest run; a tick that
 * loses the lease reports `skipped` and calls nothing. The local overlap guard of `startRecurring`
 * stays as defence in depth, so a tick never runs on top of itself either.
 */
const schedule = (options: RecurringTaskOptions): RecurringTask =>
  startRecurring({
    ...options,
    lease: repositories.jobLeases,
    owner: instanceId,
    onRun: (report) => jobRuns.record(report),
  });

const reconcileTask = schedule({
  name: 'reconcile-payments',
  everyMs: RECONCILE_EVERY_MS,
  ttlMs: RECONCILE_LEASE_MS,
  run: () => reconcile.execute(),
  onError: (error: unknown) => console.error('reconciliation failed', error),
});
const maintenanceTask = schedule({
  name: 'maintenance',
  everyMs: MAINTENANCE_EVERY_MS,
  ttlMs: MAINTENANCE_LEASE_MS,
  run: () => maintenance.execute(),
  onError: (error: unknown) => console.error('maintenance run failed', error),
});

const server = app.listen(config.port, () => {
  console.log(`Al Tiro API listening on :${config.port} (adapters: ${config.adapters})`);
  // Run once at boot, so an instance that was down catches up on what expired meanwhile, then
  // hourly. The boot run goes through the same lease and does not hold up `listen`: it may call
  // the PAC (#125), and an outage there must not fail health checks.
  void maintenanceTask.trigger();
});

const exit = (code: number): never => process.exit(code);

const shutdown = createShutdownHandler({
  server,
  stopTimers: () => {
    reconcileTask.stop();
    maintenanceTask.stop();
  },
  drainSse: () => sseClients.closeAll(),
  closeDatabase: close,
  logger,
  exit,
  deadlineMs: SHUTDOWN_DEADLINE_MS,
});

// `on`, not `once`: a second signal must reach the handler so it can force the exit (#178).
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void shutdown(signal));
}
installFatalHandlers({ process, logger, exit });
