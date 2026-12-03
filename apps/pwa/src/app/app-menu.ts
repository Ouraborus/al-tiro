import type { Strings } from '../i18n/es-MX';
import type { AtBottomSheet } from '../ui';
import type { AppServices } from './composition-root';
import type { NavigateOptions } from './feature';
import { PATHS } from './paths';

export interface AppMenuOptions {
  readonly strings: Strings;
  readonly services: AppServices;
  /** Same-origin navigation, so links and actions behave like every other screen change. */
  readonly navigate: (path: string, options?: NavigateOptions) => Promise<void>;
  readonly win?: Window;
}

export interface AppMenu {
  /** The sheet element. The shell appends it to `<body>` once, next to the toasts. */
  readonly element: HTMLElement;
  open(): void;
  close(): void;
  /** Removes the sheet and its window listener (the shell's `stop`, used by tests). */
  destroy(): void;
}

/** Where a destination can be reached from: the address and how to tell it is current. */
type Destination = 'home' | 'merchant' | 'panel' | 'staff';

interface MenuEntry {
  readonly destination: Destination;
  readonly href: string;
  readonly icon: string;
  readonly label: string;
  readonly hint: string;
}

const DESTINATIONS: readonly Destination[] = ['home', 'merchant', 'panel', 'staff'];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name: string): HTMLElement {
  const node = el('span', 'at-icon');
  node.style.setProperty('--icon', `var(--icon-${name})`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/** Which destination the current address belongs to, for `aria-current` and ordering. */
function destinationOf(pathname: string): Destination | null {
  if (pathname === '/') return 'home';
  if (pathname === PATHS.merchantOnboarding || pathname.startsWith(`${PATHS.merchantOnboarding}/`)) {
    return 'merchant';
  }
  if (pathname === PATHS.merchantMetrics) return 'panel';
  if (pathname === PATHS.staff || pathname.startsWith(`${PATHS.staff}/`)) return 'staff';
  return null;
}

/**
 * The app menu (#155): one sheet with the app's destinations, reachable from the top of every
 * screen so no screen is a dead end.
 *
 * The entries are computed when it opens, not when it is built: the merchant destinations only
 * exist while this device has a merchant session (a display hint, ADR-0011), and the current
 * destination depends on the address the merchant is on. Links are plain `<a href>`: the router's
 * document listener turns them into same-document navigations, and the sheet closes on the click
 * so it never covers the next screen.
 */
export function createAppMenu({ strings, services, navigate, win = window }: AppMenuOptions): AppMenu {
  const doc = win.document;
  const copy = strings.shell.menu;
  const sheet = doc.createElement('at-bottom-sheet') as AtBottomSheet;
  const dialog = doc.createElement('dialog');
  dialog.className = 'app-menu';
  dialog.setAttribute('aria-labelledby', 'app-menu-title');
  sheet.append(dialog);

  const close = () => {
    if (dialog.open) dialog.close();
  };

  /** The destinations this visitor can reach. A merchant session adds the store owner's two. */
  const entries = (): readonly MenuEntry[] => {
    const merchant = services.merchantSession.load() !== null;
    const all: Record<Destination, MenuEntry> = {
      home: {
        destination: 'home',
        href: PATHS.home,
        icon: 'house',
        label: copy.home,
        hint: copy.homeHint,
      },
      merchant: {
        destination: 'merchant',
        href: merchant ? PATHS.merchantOnboarding : PATHS.merchantAuth,
        icon: 'store',
        label: merchant ? copy.merchant : copy.merchantGuest,
        hint: merchant ? copy.merchantHint : copy.merchantGuestHint,
      },
      panel: {
        destination: 'panel',
        href: PATHS.merchantMetrics,
        icon: 'chart-bar',
        label: copy.panel,
        hint: copy.panelHint,
      },
      staff: {
        destination: 'staff',
        href: PATHS.staff,
        icon: 'user',
        label: copy.staff,
        hint: copy.staffHint,
      },
    };
    const destinations = merchant
      ? DESTINATIONS
      : DESTINATIONS.filter((destination) => destination !== 'panel');
    return destinations.map((destination) => all[destination]);
  };

  const leadIcon = (name: string): HTMLElement => {
    const lead = el('span', 'at-row__lead');
    lead.append(icon(name));
    return lead;
  };

  const text = (label: string, hint: string): HTMLElement => {
    const body = el('span', 'at-row__body');
    body.append(el('span', 'at-row__title', label), el('span', 'at-row__meta', hint));
    return body;
  };

  const trail = (name: string, current: boolean): HTMLElement => {
    const cell = el('span', 'at-row__trail');
    const glyph = icon(name);
    if (current) glyph.classList.add('app-menu__check');
    cell.append(glyph);
    return cell;
  };

  const row = (entry: MenuEntry, current: boolean): HTMLLIElement => {
    const item = el('li');
    const link = el('a', 'at-row app-menu__link');
    link.href = entry.href;
    if (current) link.setAttribute('aria-current', 'page');
    link.append(
      leadIcon(entry.icon),
      text(entry.label, entry.hint),
      trail(current ? 'check' : 'caret-right', current),
    );
    item.append(link);
    return item;
  };

  /** "Cerrar sesión" from anywhere the merchant can be: revokes the cookie and forgets the hint. */
  const signOut = (): HTMLLIElement => {
    const item = el('li');
    const button = el('button', 'at-row app-menu__link app-menu__link--danger');
    button.type = 'button';
    button.append(leadIcon('sign-out'), text(copy.signOut, copy.signOutHint), trail('caret-right', false));
    button.addEventListener('click', () => {
      close();
      services.merchantSession.clear();
      void services.merchantApi.signOut();
      void navigate(PATHS.merchantAuth, { replace: true });
    });
    item.append(button);
    return item;
  };

  const render = (): void => {
    const current = destinationOf(win.location.pathname);
    const list = el('ul', 'at-list app-menu__list');
    for (const entry of entries()) list.append(row(entry, entry.destination === current));
    if (services.merchantSession.load() !== null) list.append(signOut());

    const head = el('div', 'app-menu__head');
    const title = el('h2', 'app-menu__title', copy.title);
    title.id = 'app-menu-title';
    const dismiss = el('button', 'at-icon-button app-menu__close');
    dismiss.type = 'button';
    dismiss.autofocus = true;
    dismiss.setAttribute('aria-label', copy.close);
    dismiss.append(icon('close'));
    dismiss.addEventListener('click', close);
    head.append(title, dismiss);

    const nav = el('nav');
    nav.setAttribute('aria-label', copy.title);
    nav.append(list);
    dialog.replaceChildren(head, nav);
  };

  // A tap on a destination closes the sheet before the router swaps the screen underneath.
  dialog.addEventListener('click', (event) => {
    if ((event.target as Element | null)?.closest?.('a[href]')) close();
  });
  // Browser back/forward while the sheet is open moves to another screen: do not cover it.
  const onPopState = () => close();
  win.addEventListener('popstate', onPopState);

  return {
    element: sheet,
    open() {
      if (dialog.open) return;
      render();
      sheet.show();
    },
    close,
    destroy() {
      close();
      win.removeEventListener('popstate', onPopState);
      sheet.remove();
    },
  };
}

/**
 * The menu button screens put in their top row. It is a plain icon button: the sheet is owned by
 * the shell, so a screen only says "open the menu".
 */
export function createMenuTrigger(strings: Strings, openMenu: (() => void) | undefined): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'at-icon-button app-menu-trigger';
  button.setAttribute('aria-label', strings.shell.menu.open);
  button.setAttribute('aria-haspopup', 'dialog');
  button.append(icon('list'));
  button.addEventListener('click', () => openMenu?.());
  return button;
}
