/**
 * Registers the service worker (production builds only; see `main.ts`). When a newer version
 * has been downloaded and is waiting, `onUpdateReady` is called once so the shell can say so.
 */
export function registerServiceWorker(win: Window, onUpdateReady: () => void): void {
  const container = win.navigator.serviceWorker as ServiceWorkerContainer | undefined;
  if (!container) return;

  const register = () => {
    container
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          worker?.addEventListener('statechange', () => {
            // A controller already exists: this is an update, not the first install.
            if (worker.state === 'installed' && container.controller) onUpdateReady();
          });
        });
      })
      .catch(() => {
        // No service worker (private mode, unsupported): the app still works online.
      });
  };

  if (win.document.readyState === 'complete') register();
  else win.addEventListener('load', register, { once: true });
}
