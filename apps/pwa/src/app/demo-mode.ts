import type { Strings } from '../i18n/es-MX';
import { DEMO_NOTICE_TOGGLE, type AtDemoNotice, type DemoNoticeToggleDetail } from '../ui';
import type { DemoAudience } from '../services/demo-notice-preference';
import type { AppServices } from './composition-root';
import type { FeatureDefinition } from './feature';

export type { DemoAudience };

/**
 * The one app-level signal behind the demo-mode notice (#213): which side of the app the screen
 * belongs to and whether that store's payments are simulated. It is always derived from what the
 * API said (`paymentMode`, `livePaymentsAllowed`), never guessed by a screen.
 */
export interface DemoModeSignal {
  readonly audience: DemoAudience;
  readonly simulated: boolean;
}

/** A shopper's store is simulated when the API serves it with the simulated provider. */
export const shopperDemoMode = (store: { readonly paymentMode: 'live' | 'demo' }): DemoModeSignal => ({
  audience: 'shopper',
  simulated: store.paymentMode === 'demo',
});

/**
 * A merchant is in demo mode when one of the stores on screen may not use its own pey account.
 * HACKATHON(#31): remove after Hackatón México 2026
 */
export const merchantDemoMode = (
  stores: readonly { readonly livePaymentsAllowed: boolean }[],
): DemoModeSignal => ({
  audience: 'merchant',
  simulated: stores.some((store) => !store.livePaymentsAllowed),
});

export interface DemoNoticeController {
  readonly element: AtDemoNotice;
  /** The router mounted another screen (or a shell message: `null`). */
  navigated(feature: FeatureDefinition | null): void;
  destroy(): void;
}

/**
 * Owns the single `<at-demo-notice>` of the app. On every navigation it resets to what the new
 * screen's audience allows: a shopper screen reads the stored session at once, a merchant screen
 * waits for the screen to report its store, any other screen hides it. Screens report through
 * the `demo-mode` bus event. Staying on the same side keeps the notice as it is, so it is not
 * announced again on every step of the journey. Collapsing lasts for the browsing session.
 */
export function createDemoNotice(options: {
  readonly doc: Document;
  readonly strings: Strings;
  readonly services: AppServices;
}): DemoNoticeController {
  const { doc, strings, services } = options;
  const copy = strings.shell.demoNotice;
  const element = doc.createElement('at-demo-notice');
  element.hidden = true;
  element.setAttribute('chip-label', copy.chip);
  element.setAttribute('collapse-label', copy.collapse);
  element.setAttribute('expand-label', copy.expand);

  let audience: DemoAudience | null = null;

  const show = (signal: DemoModeSignal | null): void => {
    if (signal === null || !signal.simulated) {
      element.hidden = true;
      return;
    }
    const text = copy[signal.audience];
    element.setAttribute('heading', text.heading);
    element.setAttribute('body', text.body);
    element.collapsed = services.demoNotice.isCollapsed(signal.audience);
    const appearing = element.hidden;
    element.hidden = false;
    // A notice that just appeared is announced once; a collapsed one stays quiet (the chip is enough).
    if (appearing && !element.collapsed) element.announce();
  };

  const stopSignal = services.bus.on('demo-mode', (signal) => {
    // A late report from a screen the shopper already left must not change the current one.
    if (signal.audience === audience) show(signal);
  });

  const onToggle = (event: Event) => {
    if (audience === null) return;
    services.demoNotice.setCollapsed(
      audience,
      (event as CustomEvent<DemoNoticeToggleDetail>).detail.collapsed,
    );
  };
  element.addEventListener(DEMO_NOTICE_TOGGLE, onToggle);

  return {
    element,
    navigated(feature) {
      const next = feature?.audience ?? null;
      if (next === audience) return;
      audience = next;
      if (next === 'shopper') {
        const session = services.session.load();
        show(session ? shopperDemoMode(session.store) : null);
      } else {
        show(null);
      }
    },
    destroy() {
      stopSignal();
      element.removeEventListener(DEMO_NOTICE_TOGGLE, onToggle);
      element.remove();
    },
  };
}
