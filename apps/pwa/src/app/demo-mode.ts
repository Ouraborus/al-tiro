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
 * Owns the single `<at-demo-notice>` of the app (#213, #398). On every navigation it resets to
 * what the new screen's audience allows: a shopper screen reads the stored session at once, a
 * merchant screen waits for the screen to report its store, any other screen hides it. Screens
 * report through the `demo-mode` bus event. Staying on the same side keeps the notice as it is,
 * so it is not announced again on every step of the journey. Collapsing lasts for the browsing
 * session.
 *
 * The notice is part of the layout: the shell hands the router's outlet and the controller seats
 * the element at the end of the current screen's band (under its title). A screen that replaces
 * all of its children rebuilds the band too, so a `MutationObserver` re-homes the notice after
 * any re-render; the element is the same instance, so the collapse state and the announcement
 * survive. Nothing is ever positioned over the content.
 */
export function createDemoNotice(options: {
  readonly doc: Document;
  readonly strings: Strings;
  readonly services: AppServices;
  /** The element the router mounts screens into. */
  readonly outlet: HTMLElement;
}): DemoNoticeController {
  const { doc, strings, services, outlet } = options;
  const copy = strings.shell.demoNotice;
  const element = doc.createElement('at-demo-notice');
  element.hidden = true;
  element.setAttribute('strip-label', copy.strip);
  element.setAttribute('collapse-label', copy.collapse);
  element.setAttribute('expand-label', copy.expand);

  let audience: DemoAudience | null = null;
  /** The current screen asks for the folded strip (the camera scanner, whose content is full-screen). */
  let preferStrip = false;

  /**
   * Seats the notice inside the current screen's band heading block (or at the end of the band
   * when it has no title), after the band's own content. The band is a block/grid container of
   * its own, so the extra child is in the normal flow; it never changes the screen root's grid
   * rows (which every screen fixes: band, content, action).
   *
   * The camera scanner paints its own dark header instead of using `.at-band`, with its controls
   * fixed over the screen: there the notice goes **above the title**, as the first row of the
   * block that holds the `h1`. It stays in flow, and at 200 % text it cannot end up behind the
   * fixed dock, where a pointer user could not touch it.
   */
  const place = (): void => {
    const view = outlet.firstElementChild as HTMLElement | null;
    if (view === null) return;
    const band = view.querySelector<HTMLElement>('.at-band');
    if (band !== null) {
      const host = band.querySelector<HTMLElement>('.at-band__body') ?? band;
      if (element.parentElement !== host) host.append(element);
      return;
    }
    const heading = view.querySelector<HTMLElement>('h1')?.parentElement ?? null;
    if (heading !== null) {
      // Idempotent: prepending an element that is already first would loop the observer.
      if (heading.firstElementChild !== element) heading.prepend(element);
      return;
    }
    if (element.parentElement !== view) view.append(element);
  };
  const observer = new MutationObserver(() => place());
  observer.observe(outlet, { childList: true, subtree: true });

  const show = (signal: DemoModeSignal | null): void => {
    if (signal === null || !signal.simulated) {
      element.hidden = true;
      return;
    }
    const text = copy[signal.audience];
    element.setAttribute('heading', text.heading);
    element.setAttribute('body', text.body);
    element.collapsed = preferStrip || services.demoNotice.isCollapsed(signal.audience);
    const appearing = element.hidden;
    element.hidden = false;
    // A notice that just appeared is announced once; a collapsed one stays quiet (the strip is enough).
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
      const strip = feature?.demoNotice === 'collapsed';
      if (next === audience) {
        preferStrip = strip;
        // Moving between screens of the same side keeps the user's choice, except on a screen
        // that must not be covered: there the notice folds again until the next screen.
        if (next !== null && !element.hidden) {
          element.collapsed = strip || services.demoNotice.isCollapsed(next);
        }
        return;
      }
      audience = next;
      preferStrip = strip;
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
      observer.disconnect();
      element.remove();
    },
  };
}
