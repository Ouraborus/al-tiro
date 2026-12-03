import { createAppServices, readConfig } from './app/composition-root';
import { startShell } from './app/shell';
import { registerServiceWorker } from './app/sw-registration';
import { FEATURES } from './features';
import { esMX } from './i18n/es-MX';
import { defineElements } from './ui';
import './app/shell.css';

/**
 * PWA entry point (#185): the only place that knows both the shell (`./app`) and the feature
 * registry (`./features`). `src/app` must never import `src/features`; features may import the
 * shell, which keeps the dependency direction acyclic.
 */
const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root element');

defineElements();
const services = createAppServices(window, readConfig(import.meta.env));
const shell = startShell({ root, strings: esMX, services, features: FEATURES });

if (import.meta.env.PROD) {
  registerServiceWorker(window, () => shell.toasts.show(esMX.shell.update.ready, { durationMs: 8_000 }));
}
