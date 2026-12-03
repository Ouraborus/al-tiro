import { composeApp } from './composition-root.js';
import { loadConfig } from './config.js';

const RECONCILE_EVERY_MS = 15_000;
/** The retired webhook secret must not outlive its 24 h window by much (#109, ADR-0010). */
const CLEANUP_RETIRED_WEBHOOK_SECRETS_EVERY_MS = 60 * 60_000;

const config = loadConfig();
const { app, reconcile, cleanupRetiredWebhookSecrets, close, ready } = composeApp(config);
await ready;

// Run once at boot, so an instance that was down catches up on windows that closed meanwhile,
// then hourly. Both jobs are unref'd: they must not keep the process alive.
await cleanupRetiredWebhookSecrets.execute().catch((error: unknown) => {
  console.error('retired webhook secret cleanup failed', error);
});

const server = app.listen(config.port, () => {
  console.log(`Al Tiro API listening on :${config.port} (adapters: ${config.adapters})`);
});

const timer = setInterval(() => {
  reconcile.execute().catch((error: unknown) => console.error('reconciliation failed', error));
}, RECONCILE_EVERY_MS);
timer.unref();

const cleanupTimer = setInterval(() => {
  cleanupRetiredWebhookSecrets.execute().catch((error: unknown) => {
    console.error('retired webhook secret cleanup failed', error);
  });
}, CLEANUP_RETIRED_WEBHOOK_SECRETS_EVERY_MS);
cleanupTimer.unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(timer);
    clearInterval(cleanupTimer);
    server.close(() => {
      close();
      process.exit(0);
    });
  });
}
