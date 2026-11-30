import { esMX } from '../i18n/es-MX';
import { defineElements } from '../ui';
import { createAppServices, readConfig } from './composition-root';
import { FEATURES } from './features';
import { startShell } from './shell';
import { registerServiceWorker } from './sw-registration';
import './shell.css';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root element');

defineElements();
const services = createAppServices(window, readConfig(import.meta.env));
const shell = startShell({ root, strings: esMX, services, features: FEATURES });

if (import.meta.env.PROD) {
  registerServiceWorker(window, () => shell.toasts.show(esMX.shell.update.ready, { durationMs: 8_000 }));
}
