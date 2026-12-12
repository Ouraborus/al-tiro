import type { Strings } from '../i18n/es-MX';
import type { AtToastRegion } from '../ui';
import { createAppMenu } from './app-menu';
import { createDemoNotice } from './demo-mode';
import type { AppServices } from './composition-root';
import { installErrorBoundary, type ErrorBoundary } from './errors';
import type { FeatureDefinition } from './feature';
import { Router } from './router';

export interface ShellOptions {
  /** The `<main>` element the app renders into. */
  readonly root: HTMLElement;
  readonly strings: Strings;
  readonly services: AppServices;
  readonly features: readonly FeatureDefinition[];
  readonly win?: Window;
}

export interface Shell {
  readonly router: Router;
  readonly toasts: AtToastRegion;
  /** The last-resort boundary: unexpected failures never leave a blank screen. */
  readonly errors: ErrorBoundary;
  /** Resolves once the first screen is in the document. */
  readonly ready: Promise<void>;
  stop(): void;
}

/**
 * The frame every screen plugs into. It owns what no single screen should: routing, the toast
 * region, the app menu, connectivity feedback, sending scans that were made offline, and the
 * last-resort error boundary.
 */
export function startShell({ root, strings, services, features, win = window }: ShellOptions): Shell {
  const doc = win.document;
  const outlet = doc.createElement('div');
  outlet.className = 'app-view';
  root.replaceChildren(outlet);

  let toasts = doc.querySelector<AtToastRegion>('at-toast-region');
  if (!toasts) {
    toasts = doc.createElement('at-toast-region') as AtToastRegion;
    doc.body.append(toasts);
  }
  const region = toasts;

  const setConnectivity = (online: boolean) => {
    doc.documentElement.dataset['connectivity'] = online ? 'online' : 'offline';
  };
  setConnectivity(services.connectivity.online);

  const stopConnectivity = services.connectivity.subscribe((online) => {
    setConnectivity(online);
    services.bus.emit('connectivity-changed', { online });
    region.show(online ? strings.shell.connectivity.online : strings.shell.connectivity.offline, {
      tone: online ? 'success' : 'info',
      durationMs: online ? 3_000 : 6_000,
    });
  });

  const stopScans = services.scans.start((report) => {
    if (report.cart) {
      services.session.saveCart(report.cart);
      services.bus.emit('cart-changed', { cart: report.cart });
    }
    for (const rejected of report.rejected) services.bus.emit('scan-rejected', rejected);
    if (report.synced > 0) region.show(strings.shell.scanQueue.synced(report.synced), { tone: 'success' });
    // A scan kept while offline that the server refuses on flush used to vanish silently: the
    // shopper believed it was in the cart. It is announced now, not just emitted.
    const ended = report.ended.at(-1);
    if (ended) {
      // The visit is over (#195): say it once, with the way forward, instead of asking the shopper
      // to rescan into a session that no longer exists.
      services.bus.emit('session-ended', { sessionId: ended.sessionId, code: ended.code });
      region.show(strings.shell.scanQueue.sessionEnded(ended.discarded), { tone: 'danger' });
    } else if (report.rejected.length > 0) {
      region.show(strings.shell.scanQueue.rejected(report.rejected.length), { tone: 'danger' });
    }
  });

  // One demo-mode notice for the whole app (#213, #398): it follows the screen's audience and the
  // `demo-mode` signal screens report from the API, never a per-screen guess. The controller seats
  // it in the current screen's band and re-homes it when a screen re-renders, so it stays in flow.
  const demoNotice = createDemoNotice({ doc, strings, services, outlet });

  // Installed before the first screen renders, so a screen that throws has somewhere to land.
  const errors = installErrorBoundary({ win, root, strings });

  const router = new Router({
    features,
    outlet,
    strings,
    services,
    openMenu: () => menu.open(),
    toast: (message) => region.show(message, { tone: 'success' }),
    win,
    onRenderError: (error) => errors.show(error),
    onNavigate: (feature) => demoNotice.navigated(feature),
  });
  // One sheet for the whole app (#155): screens render only the trigger, the shell owns the
  // destinations. It is created after the router so its sign-out can navigate through it.
  const menu = createAppMenu({
    strings,
    services,
    navigate: (path, options) => router.navigate(path, options),
    win,
  });
  doc.body.append(menu.element);

  const ready = router.start();

  return {
    router,
    toasts: region,
    errors,
    ready,
    stop() {
      router.stop();
      menu.destroy();
      demoNotice.destroy();
      errors.stop();
      stopConnectivity();
      stopScans();
    },
  };
}
