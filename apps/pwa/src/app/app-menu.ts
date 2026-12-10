import type { AccountRoleDto } from '@al-tiro/contracts';
import type { Strings } from '../i18n/es-MX';
import type { AppServices } from './composition-root';
import type { NavigateOptions } from './feature';
import { clearMerchantState } from '../services/merchant-state';
import { PATHS } from './paths';
import { el, icon, type AtBottomSheet } from '../ui';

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
type Destination =
  | 'home'
  | 'purchases'
  | 'impact'
  | 'merchant'
  | 'panel'
  | 'products'
  | 'team'
  | 'staff'
  | 'admin'
  | 'access'
  | 'receipt';

interface MenuEntry {
  readonly destination: Destination;
  readonly href: string;
  readonly icon: string;
  readonly label: string;
  readonly hint: string;
}

/** Which destination the current address belongs to, for `aria-current` and ordering. */
function destinationOf(pathname: string): Destination | null {
  if (pathname === '/') return 'home';
  if (pathname === PATHS.impactCalculator) return 'impact';
  // The team screen lives under `/alta`; check it before the onboarding prefix claims it.
  if (pathname === PATHS.merchantStaff) return 'team';
  if (pathname === PATHS.merchantOnboarding || pathname.startsWith(`${PATHS.merchantOnboarding}/`)) {
    return 'merchant';
  }
  if (pathname === PATHS.merchantMetrics) return 'panel';
  if (pathname === PATHS.merchantProductsHome) return 'products';
  if (pathname === PATHS.staff || pathname.startsWith(`${PATHS.staff}/`)) return 'staff';
  if (pathname === PATHS.admin) return 'admin';
  if (pathname === PATHS.access) return 'access';
  if (pathname === PATHS.receipt) return 'receipt';
  if (pathname === PATHS.purchases || pathname.startsWith(`${PATHS.purchases}/`)) return 'purchases';
  return null;
}

/** Every destination, before the role picks which ones this account gets. */
function allMenuEntries(copy: Strings['shell']['menu']): Record<Destination, MenuEntry> {
  return {
    home: {
      destination: 'home',
      href: PATHS.home,
      icon: 'house',
      label: copy.home,
      hint: copy.homeHint,
    },
    purchases: {
      destination: 'purchases',
      href: PATHS.purchases,
      icon: 'receipt',
      label: copy.purchases,
      hint: copy.purchasesHint,
    },
    impact: {
      destination: 'impact',
      href: PATHS.impactCalculator,
      icon: 'clock',
      label: copy.impact,
      hint: copy.impactHint,
    },
    merchant: {
      destination: 'merchant',
      href: PATHS.merchantOnboarding,
      icon: 'store',
      label: copy.merchant,
      hint: copy.merchantHint,
    },
    panel: {
      destination: 'panel',
      href: PATHS.merchantMetrics,
      icon: 'chart-bar',
      label: copy.panel,
      hint: copy.panelHint,
    },
    products: {
      destination: 'products',
      href: PATHS.merchantProductsHome,
      icon: 'basket',
      label: copy.products,
      hint: copy.productsHint,
    },
    team: {
      destination: 'team',
      href: PATHS.merchantStaff,
      icon: 'user',
      label: copy.team,
      hint: copy.teamHint,
    },
    staff: {
      destination: 'staff',
      href: PATHS.staff,
      icon: 'user',
      label: copy.staff,
      hint: copy.staffHint,
    },
    admin: {
      destination: 'admin',
      href: PATHS.admin,
      icon: 'shield',
      label: copy.admin,
      hint: copy.adminHint,
    },
    access: {
      destination: 'access',
      href: PATHS.access,
      icon: 'arrow-right',
      label: copy.enter,
      hint: copy.enterHint,
    },
    receipt: {
      destination: 'receipt',
      href: PATHS.receipt,
      icon: 'receipt',
      label: copy.receipt,
      hint: copy.receiptHint,
    },
  };
}

const ROLE_DESTINATIONS: Partial<Record<AccountRoleDto, readonly Destination[]>> = {
  buyer: ['home', 'purchases', 'impact'],
  // The team follows the stores (#338); a seller verifies the exit at their own stores (#339).
  seller: ['panel', 'products', 'merchant', 'team', 'staff', 'impact'],
  reviewer: ['staff', 'impact'],
  admin: ['admin', 'impact'],
};

/** The destinations a role can reach; a visitor without a session gets the public way in. */
function entriesFor(
  all: Record<Destination, MenuEntry>,
  role: AccountRoleDto | null,
  copy: Strings['shell']['menu'],
): readonly MenuEntry[] {
  const fallback: readonly Destination[] = ['home', 'impact', 'access'];
  const destinations = role === null ? fallback : (ROLE_DESTINATIONS[role] ?? fallback);
  return destinations.map((destination) => {
    const entry = all[destination];
    // The reviewer's list entry says what they do all day; a seller gets the exit action (#339).
    return role === 'seller' && destination === 'staff'
      ? { ...entry, label: copy.verifyExit, hint: copy.verifyExitHint }
      : entry;
  });
}

/**
 * The app menu (#155): one sheet with the destinations of the signed-in role, reachable from the
 * top of every screen so no screen is a dead end.
 *
 * The entries are computed when it opens, not when it is built, and they are **different for each
 * role** (ADR-0020): a buyer sees the shopping destinations, a seller the store ones, a reviewer
 * the exit checks and an admin the platform overview. The session is a display hint (ADR-0011);
 * every destination is still guarded by the router and the API. Links are plain `<a href>`: the
 * router's document listener turns them into same-document navigations, and the sheet closes on
 * the click so it never covers the next screen.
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

  /** Every destination the app knows, before the role decides which ones this account gets. */
  const all = allMenuEntries(copy);
  const entries = (): readonly MenuEntry[] => {
    const destinations = entriesFor(all, services.merchantSession.load()?.merchant.role ?? null, copy);
    // A paid receipt stays reachable from here until it expires (#292), whoever the account is:
    // the purchase belongs to the phone, and the receipt is the shopper's proof to leave.
    return services.session.lastReceipt() === null ? destinations : [...destinations, all.receipt];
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

  /** "Cerrar sesión" from anywhere the account can be: one credential, whoever the role is. */
  const signOut = (): HTMLLIElement => {
    const item = el('li');
    const button = el('button', 'at-row app-menu__link app-menu__link--danger');
    button.type = 'button';
    button.append(leadIcon('sign-out'), text(copy.signOut, copy.signOutHint), trail('caret-right', false));
    button.addEventListener('click', () => {
      close();
      // The account, the store record, a reviewer's staff token, the open visit and any queued
      // scan belong to the person who is leaving: the next account starts clean (#195).
      clearMerchantState(services);
      void services.merchantApi.signOut();
      void navigate(PATHS.access, { replace: true });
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
