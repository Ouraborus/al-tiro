import type { AccountRoleDto } from '@al-tiro/contracts';
import type { Strings } from '../i18n/es-MX';
import type { AppServices } from './composition-root';
import type { FeatureDefinition, FeatureView, NavigateOptions, ViewContext } from './feature';
import { PATHS } from './paths';
import { roleHome } from './roles';
import { compileRoute, type RouteParams, type RoutePattern } from './route-pattern';
import { createShellMessage, type ShellMessageKind } from './shell-message';

export type NavigationDirection = 'forward' | 'backward' | 'none';

export interface RouterOptions {
  readonly features: readonly FeatureDefinition[];
  /** Where screens are mounted. */
  readonly outlet: HTMLElement;
  readonly strings: Strings;
  readonly services: AppServices;
  /** Opens the shell's app menu; screens receive it as `ViewContext.openMenu` (#155). */
  readonly openMenu?: () => void;
  /** Shows a success toast through the shell's region; screens receive it as `ViewContext.toast`. */
  readonly toast?: (message: string) => void;
  readonly win?: Window;
  /**
   * A screen threw while rendering (its element failed to mount, the swap failed). The shell
   * replaces the screen with the last-resort error state; without it the rejection is rethrown.
   */
  readonly onRenderError?: (error: unknown) => void;
  /**
   * Called right before a screen (or a shell message: `null`) is swapped in, so shell-level UI
   * that depends on the screen (the demo-mode notice) resets before the screen reports.
   */
  readonly onNavigate?: (feature: FeatureDefinition | null) => void;
}

type Resolution =
  | { readonly kind: 'feature'; readonly feature: FeatureDefinition; readonly params: RouteParams }
  | { readonly kind: 'message'; readonly message: ShellMessageKind };

interface HistoryState {
  readonly index: number;
}

interface ViewTransitionLike {
  /** Rejects with an AbortError when a newer transition skips this one. */
  readonly ready: Promise<void>;
  readonly updateCallbackDone: Promise<void>;
  /** Rejects with an AbortError when a newer transition skips this one. */
  readonly finished: Promise<void>;
}

type StartViewTransition = (update: () => void) => ViewTransitionLike;

/**
 * Addresses that predate the unified login (ADR-0020). They keep working by redirecting once,
 * so an old bookmark or an already-shared link does not become a 404.
 */
const LEGACY_PATHS: Readonly<Record<string, string>> = {
  '/alta/acceso': PATHS.access,
};

/**
 * Client-side router for the PWA.
 *
 * - Real URLs with the History API, so links can be shared, reloaded and opened in a new tab,
 *   and the OS back gesture works.
 * - Same-origin `<a href>` clicks are handled here; screens write plain links.
 * - Each screen's code is loaded on first visit (`FeatureDefinition.load`).
 * - Screens swap inside a view transition that slides forward or back along the journey
 *   (modern-web-guidance "directional-navigation-transitions"); without View Transitions
 *   support, or with reduced motion, the swap is instant.
 * - After every navigation focus moves to the new screen's `<h1>` and the document title
 *   changes, so screen readers announce where the shopper is.
 */
export class Router {
  private readonly routes: readonly { feature: FeatureDefinition; pattern: RoutePattern }[];
  private readonly win: Window;
  private readonly loads = new Map<string, Promise<string>>();
  private index = 0;
  private currentOrder = 0;
  private generation = 0;
  /**
   * `pathname + search` of the screen currently painted. A popstate that only changed the hash
   * (an in-page anchor, or Back/Forward between fragments) is the browser's scroll and history
   * restoration: it must not re-render the screen (#418).
   */
  private renderedPath = '';
  private stopListening: (() => void) | null = null;

  constructor(private readonly options: RouterOptions) {
    this.win = options.win ?? window;
    const seen = new Set<string>();
    this.routes = options.features.map((feature) => {
      if (seen.has(feature.id)) throw new Error(`Duplicate feature id "${feature.id}"`);
      seen.add(feature.id);
      return { feature, pattern: compileRoute(feature.path) };
    });
  }

  /** Renders the current URL and starts listening to links and history. */
  start(): Promise<void> {
    const onPopState = (event: PopStateEvent) => {
      // Hash-only history moves are the browser's job: re-rendering would reset the screen, lose
      // the jump and restart any media, and the anchor's target is already on the page. A
      // pathname or query change still renders (that is a different screen).
      const { pathname, search } = this.win.location;
      if (`${pathname}${search}` === this.renderedPath) return;
      const index = (event.state as HistoryState | null)?.index ?? 0;
      const direction: NavigationDirection = index < this.index ? 'backward' : 'forward';
      this.index = index;
      void this.render(direction);
    };
    const onClick = (event: MouseEvent) => this.onLinkClick(event);
    this.win.addEventListener('popstate', onPopState);
    this.win.document.addEventListener('click', onClick);
    this.stopListening = () => {
      this.win.removeEventListener('popstate', onPopState);
      this.win.document.removeEventListener('click', onClick);
    };

    const state = this.win.history.state as HistoryState | null;
    this.index = state?.index ?? 0;
    this.win.history.replaceState({ index: this.index } satisfies HistoryState, '');
    return this.render('none');
  }

  stop(): void {
    this.stopListening?.();
    this.stopListening = null;
  }

  /** Goes to `path` (same origin). Resolves when the new screen is in the document. */
  navigate(path: string, options: NavigateOptions = {}): Promise<void> {
    const url = new URL(path, this.win.location.href);
    if (url.origin !== this.win.location.origin) {
      this.win.location.assign(url.href);
      return Promise.resolve();
    }
    const target = `${url.pathname}${url.search}${url.hash}`;
    if (options.replace) {
      this.win.history.replaceState({ index: this.index } satisfies HistoryState, '', target);
    } else {
      this.index += 1;
      this.win.history.pushState({ index: this.index } satisfies HistoryState, '', target);
    }
    return this.render(null);
  }

  /** Which screen (or shell message) a path shows. Exposed for tests and diagnostics. */
  resolve(pathname: string): Resolution {
    for (const { feature, pattern } of this.routes) {
      const params = pattern.match(pathname);
      if (params) return { kind: 'feature', feature, params };
    }
    return { kind: 'message', message: 'not-found' };
  }

  private onLinkClick(event: MouseEvent): void {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element | null)?.closest?.('a[href]');
    if (!(link instanceof HTMLAnchorElement)) return;
    if (link.target && link.target !== '_self') return;
    if (link.hasAttribute('download') || link.dataset['router'] === 'off') return;
    const url = new URL(link.href, this.win.location.href);
    if (url.origin !== this.win.location.origin) return;
    event.preventDefault();
    void this.navigate(`${url.pathname}${url.search}${url.hash}`);
  }

  /**
   * Renders the current address. A screen that throws while rendering is reported to
   * `onRenderError` (the shell's last-resort boundary) instead of leaving a half-swapped screen.
   */
  private async render(direction: NavigationDirection | null): Promise<void> {
    const generation = ++this.generation;
    try {
      await this.renderView(direction, generation);
    } catch (error) {
      if (generation !== this.generation) return;
      if (this.options.onRenderError) this.options.onRenderError(error);
      else throw error;
    }
  }

  /** `direction` null: derive it from the journey order of the destination. */
  private async renderView(direction: NavigationDirection | null, generation: number): Promise<void> {
    const { pathname, search } = this.win.location;
    const legacy = LEGACY_PATHS[pathname];
    if (legacy !== undefined) {
      await this.navigate(legacy, { replace: true });
      return;
    }
    const resolution = this.resolve(pathname);
    if (resolution.kind === 'feature') {
      const redirect = this.accessRedirect(resolution.feature, pathname, search);
      if (redirect !== null) {
        await this.navigate(redirect, { replace: true });
        return;
      }
    }
    const context = { route: pathname, online: this.win.navigator.onLine };

    let view: HTMLElement;
    let title: string;
    let order: number;
    if (resolution.kind === 'feature') {
      const { feature, params } = resolution;
      order = feature.order;
      title = `${feature.title(this.options.strings)} · ${this.options.strings.app.name}`;
      try {
        const tag = await this.load(feature);
        view = this.createView(tag, feature, params, new URLSearchParams(search));
      } catch {
        this.loads.delete(feature.id);
        view = createShellMessage('load-failed', this.options.strings, {
          retry: () => this.win.location.reload(),
          ...(this.options.openMenu ? { openMenu: this.options.openMenu } : {}),
          ...context,
        });
        title = this.options.strings.shell.loadFailed.title;
      }
    } else {
      order = 0;
      view = createShellMessage(resolution.message, this.options.strings, {
        ...(this.options.openMenu ? { openMenu: this.options.openMenu } : {}),
        ...context,
      });
      title = `${this.options.strings.shell.notFound.title} · ${this.options.strings.app.name}`;
    }

    // A newer navigation started while this screen's code was loading: let it win.
    if (generation !== this.generation) return;

    // From here on this pathname+search is what is painted; a later hash-only popstate is a
    // fragment jump, not a screen change.
    this.renderedPath = `${pathname}${search}`;
    this.options.onNavigate?.(resolution.kind === 'feature' ? resolution.feature : null);
    const resolvedDirection = direction ?? (order >= this.currentOrder ? 'forward' : 'backward');
    this.currentOrder = order;
    await this.swap(view, resolvedDirection);
    this.win.document.title = title;
    focusHeading(view);
  }

  /**
   * The role guard (ADR-0020). A visitor without a session goes to the unified login with the
   * address to come back to; a signed-in account that opens another role's screen goes to its own
   * home instead of seeing a screen it cannot use. Returning `null` means the screen may open.
   */
  private accessRedirect(feature: FeatureDefinition, pathname: string, search: string): string | null {
    const access = feature.access ?? 'public';
    if (access === 'public') return null;
    const hint = this.options.services.merchantSession.load();
    if (hint === null) {
      // No hint means "the visitor never signed in on this device" (or signed out on purpose).
      // Only a screen that saw the API reject a credential sends `motivo=sesion`: claiming the
      // session ended to a first-time visitor would be false.
      const back = `${pathname}${search}`;
      return `${PATHS.access}?volver=${encodeURIComponent(back)}`;
    }
    if (access === 'account') return null;
    // A screen may belong to several roles (the staff screens: a reviewer and a seller, #339).
    const roles: readonly AccountRoleDto[] = Array.isArray(access) ? access : [access];
    if (roles.includes(hint.merchant.role)) return null;
    return roleHome(hint.merchant.role);
  }

  private load(feature: FeatureDefinition): Promise<string> {
    let pending = this.loads.get(feature.id);
    if (!pending) {
      pending = feature.load();
      this.loads.set(feature.id, pending);
    }
    return pending;
  }

  private createView(tag: string, feature: FeatureDefinition, params: RouteParams, query: URLSearchParams) {
    const view = this.win.document.createElement(tag) as FeatureView;
    const context: ViewContext = {
      params,
      query,
      strings: this.options.strings,
      services: this.options.services,
      navigate: (path, options) => this.navigate(path, options),
      ...(this.options.openMenu ? { openMenu: () => this.options.openMenu?.() } : {}),
      ...(this.options.toast ? { toast: (message: string) => this.options.toast?.(message) } : {}),
    };
    view.context = context;
    view.dataset['feature'] = feature.id;
    return view;
  }

  private async swap(view: HTMLElement, direction: NavigationDirection): Promise<void> {
    const { outlet } = this.options;
    const update = () => {
      outlet.replaceChildren(view);
      this.win.scrollTo?.(0, 0);
    };

    const doc = this.win.document as Document & { startViewTransition?: StartViewTransition };
    if (direction === 'none' || typeof doc.startViewTransition !== 'function') {
      update();
      return;
    }

    // The direction is exposed as an attribute (not view-transition types) so the CSS works in
    // every browser that supports view transitions at all.
    const root = doc.documentElement;
    root.dataset['navDirection'] = direction;
    const transition = doc.startViewTransition(update);
    // A newer navigation can start another transition, which skips this one: the browser rejects
    // both `ready` and `finished` with an AbortError. It is expected, not a failure of the
    // screen, so neither may reach the last-resort boundary as an unhandled rejection.
    void transition.ready.catch(() => undefined);
    void transition.finished
      .catch(() => undefined)
      .finally(() => {
        if (root.dataset['navDirection'] === direction) delete root.dataset['navDirection'];
      });
    await transition.updateCallbackDone.catch(update);
  }
}

/** Moves focus to the screen's main heading without scrolling, so it is announced. */
function focusHeading(view: HTMLElement): void {
  const heading = view.querySelector<HTMLElement>('[data-autofocus], h1');
  if (!heading) return;
  if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
}
