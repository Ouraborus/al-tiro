import { composeApp } from './composition-root.js';
import { loadConfig } from './config.js';

const RECONCILE_EVERY_MS = 15_000;
/** Retention, orphan refs and the suspension alert are cheap; once an hour is enough (#113-#115). */
const MAINTENANCE_EVERY_MS = 60 * 60_000;

const config = loadConfig();
const { app, reconcile, maintenance, close, ready } = composeApp(config);
await ready;

// Run once at boot, so an instance that was down catches up on what expired meanwhile, then
// hourly. The boot run does not hold up `listen`: it may call the PAC (#125), and an outage there
// must not fail health checks. Runs never overlap on one instance. Both timers are unref'd.
let maintenanceRunning = false;
const runMaintenance = (): void => {
  if (maintenanceRunning) return;
  maintenanceRunning = true;
  maintenance
    .execute()
    .catch((error: unknown) => {
      console.error('maintenance run failed', error);
    })
    .finally(() => {
      maintenanceRunning = false;
    });
};

const server = app.listen(config.port, () => {
  console.log(`Al Tiro API listening on :${config.port} (adapters: ${config.adapters})`);
  runMaintenance();
});

const timer = setInterval(() => {
  reconcile.execute().catch((error: unknown) => console.error('reconciliation failed', error));
}, RECONCILE_EVERY_MS);
timer.unref();

const maintenanceTimer = setInterval(runMaintenance, MAINTENANCE_EVERY_MS);
maintenanceTimer.unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(timer);
    clearInterval(maintenanceTimer);
    server.close(() => {
      close();
      process.exit(0);
    });
  });
}
