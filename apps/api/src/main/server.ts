import { composeApp } from './composition-root.js';
import { loadConfig } from './config.js';
import { startRecurring } from './scheduler.js';
import { createShutdownHandler, installFatalHandlers } from './shutdown.js';

const RECONCILE_EVERY_MS = 15_000;
/** Retention, orphan refs and the suspension alert are cheap; once an hour is enough (#113-#115). */
const MAINTENANCE_EVERY_MS = 60 * 60_000;
/** How long `server.close` may wait for open connections before they are forced closed (#178). */
const SHUTDOWN_DEADLINE_MS = 5_000;

const config = loadConfig();
const { app, reconcile, maintenance, sseClients, logger, close, ready } = composeApp(config);
await ready;

// Both jobs share the same scheduler, so a tick that takes longer than its interval never starts a
// second run on top of itself (#176). The intervals are unref'd; the HTTP server keeps us alive.
const reconcileTask = startRecurring({
  everyMs: RECONCILE_EVERY_MS,
  run: () => reconcile.execute(),
  onError: (error: unknown) => console.error('reconciliation failed', error),
});
const maintenanceTask = startRecurring({
  everyMs: MAINTENANCE_EVERY_MS,
  run: () => maintenance.execute(),
  onError: (error: unknown) => console.error('maintenance run failed', error),
});

const server = app.listen(config.port, () => {
  console.log(`Al Tiro API listening on :${config.port} (adapters: ${config.adapters})`);
  // Run once at boot, so an instance that was down catches up on what expired meanwhile, then
  // hourly. The boot run does not hold up `listen`: it may call the PAC (#125), and an outage
  // there must not fail health checks.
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
