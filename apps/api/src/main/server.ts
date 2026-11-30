import { composeApp } from './composition-root.js';
import { loadConfig } from './config.js';

const RECONCILE_EVERY_MS = 15_000;

const config = loadConfig();
const { app, reconcile, close, ready } = composeApp(config);
await ready;

const server = app.listen(config.port, () => {
  console.log(`Al Tiro API listening on :${config.port} (adapters: ${config.adapters})`);
});

const timer = setInterval(() => {
  reconcile.execute().catch((error: unknown) => console.error('reconciliation failed', error));
}, RECONCILE_EVERY_MS);
timer.unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(timer);
    server.close(() => {
      close();
      process.exit(0);
    });
  });
}
