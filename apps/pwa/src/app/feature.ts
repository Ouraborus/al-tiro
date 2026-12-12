import type { AccountRoleDto } from '@al-tiro/contracts';
import type { Strings } from '../i18n/es-MX';
import type { AppServices } from './composition-root';
import type { DemoAudience } from '../services/demo-notice-preference';
import type { RouteParams } from './route-pattern';

/**
 * Who may open a screen (ADR-0020). `public` needs no session; `account` any signed-in role; a
 * role means exactly that role, and a list means any of those roles (the staff screens serve both
 * a reviewer and the seller who owns the stores, #339). The router checks this before the
 * screen's code loads, so a guarded screen never runs a read its role cannot answer.
 */
export type RouteAccess = 'public' | 'account' | AccountRoleDto | readonly AccountRoleDto[];

export interface NavigateOptions {
  /** Replace the current history entry instead of adding one (e.g. after a redirect). */
  readonly replace?: boolean;
}

/** What the shell hands to a screen when it mounts it. */
export interface ViewContext {
  readonly params: RouteParams;
  readonly query: URLSearchParams;
  readonly strings: Strings;
  readonly services: AppServices;
  navigate(path: string, options?: NavigateOptions): Promise<void>;
  /**
   * Opens the shell's app menu (#155). The screen only renders the trigger; the sheet, its
   * destinations and its role-aware entries belong to the shell.
   */
  openMenu?: () => void;
  /**
   * Shows the shell's toast. Short success confirmations that need no action (the catalog's
   * "Listo: … a …") are announced by the toast region; screens without a shell (tests) get none.
   */
  toast?: (message: string) => void;
}

/**
 * A screen's element. The shell sets `context` before inserting it into the document, so the
 * view can read it in `connectedCallback`. The view should render one `<h1>`: the shell moves
 * focus to it after navigating, which also announces the new screen to screen readers.
 */
export interface FeatureView extends HTMLElement {
  context: ViewContext | null;
}

/**
 * The contract every screen fulfils: `features/<name>/index.ts` exports one of these and
 * `src/features/index.ts` lists it. Nothing else in the shell changes to add a screen.
 */
export interface FeatureDefinition {
  /** Stable identifier, also used as `data-feature` on the mounted view. */
  readonly id: string;
  /** Address, e.g. `/s/:storeCode`. */
  readonly path: string;
  /**
   * Position in the shopper journey (entry 10, scanner 20, cart 30…). Moving to a higher order
   * slides forward, to a lower order slides back.
   */
  readonly order: number;
  /**
   * Which side of the app the screen belongs to, so the shell knows which demo-mode notice may
   * apply (#213). Screens without one (home, sign-in, staff) never show it.
   */
  readonly audience?: DemoAudience;
  /**
   * A screen whose content is the whole screen (the camera scanner) can ask the demo notice to
   * start as its labelled strip, so the notice never sits on that content (#398). Omitted means
   * the usual expanded card; the user's collapse choice for the session still applies.
   */
  readonly demoNotice?: 'collapsed';
  /** Who may open this screen; omitted means `public` (only the legal and login screens). */
  readonly access?: RouteAccess;
  /** Document title for the screen (the shell appends the app name). */
  readonly title: (strings: Strings) => string;
  /**
   * Loads the screen's code on first visit (its own chunk) and returns the custom element tag
   * to mount. Use `defineView` inside it.
   */
  readonly load: () => Promise<string>;
}

/** Registers a view element once (safe to call on every load). Returns its tag. */
export function defineView(tag: string, view: CustomElementConstructor): string {
  if (!customElements.get(tag)) customElements.define(tag, view);
  return tag;
}
