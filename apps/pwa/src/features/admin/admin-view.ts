import type { AdminOverviewDto, AdminStoreDto, AdminTotalsDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import {
  presentError,
  renderErrorState,
  type AppError,
  type ErrorAction,
  type ErrorIcon,
} from '../../app/errors';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { createBand, formatMoney, el, icon } from '../../ui';
import { AdminService } from './admin.service';

type Copy = ViewContext['strings']['admin'];

/** `8 dic` (the device's zone, like the rest of the app): the window is read in local days. */
const DAY = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short' });
/** `8 dic, 1:42 p.m.`: when the API built the picture. */
const DATE_TIME = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
const counts = new Intl.NumberFormat('es-MX');

type AdminState =
  /** The overview is being read from the API. */
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly overview: AdminOverviewDto }
  /** The overview could not be loaded: the shared error system offers the way out. */
  | { readonly kind: 'error'; readonly error: AppError };

/**
 * `/admin`: the platform's read-only overview for an admin account (ADR-0020). One request paints
 * the window, the platform totals (stores, sales, purchases, exit checks, accounts per role) and
 * one card per store with its owner, entry code, payment mode and numbers.
 *
 * Nothing here mutates a store, an account or a payment: the role is an observer. The window and
 * the amounts are the API's, never computed on the device; the screen only formats them, and a
 * store the demonstration seed loaded is labelled as demonstration data (#108).
 *
 * Every store's money is announced by its label-value pairs (`<dl>`), and every state change
 * (loading finished, failure, empty platform) is announced politely through one `role="status"`
 * region that stays out of the visual flow.
 */
export class AdminView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: AdminService | null = null;
  private state: AdminState = { kind: 'loading' };
  /** Polite live region: announces a finished load without a visible focus ring. */
  private announcer: HTMLElement | null = null;
  /** Monotonic id so a slow response cannot overwrite a newer retry's answer. */
  private request = 0;
  /**
   * The loading paint's heading is focused by the router and then replaced by the first data
   * render: the screen still owes that focus to its new heading (#255). Cleared once delivered,
   * and set again on an explicit retry so the recovered content is announced from its heading.
   */
  private pendingHeadingFocus = true;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('admin', 'at-screen');
    this.service = new AdminService(context.services);
    this.render();
    void this.load();
  }

  private async load(): Promise<void> {
    const service = this.service;
    if (!service) return;
    const request = ++this.request;
    this.setState({ kind: 'loading' });

    const result = await service.overview();
    if (!this.isConnected || request !== this.request) return;
    if (!result.ok) {
      if (result.error === 'session') {
        const back = encodeURIComponent(PATHS.admin);
        void this.context?.navigate(`${PATHS.access}?motivo=sesion&volver=${back}`, { replace: true });
        return;
      }
      this.setState({ kind: 'error', error: result.failure });
      return;
    }
    this.setState({ kind: 'ready', overview: result.overview });
    this.announceFinished(this.context?.strings.admin, result.overview);
  }

  /** The admin asked again: the heading takes the keyboard once the answer lands. */
  private retry(): void {
    this.pendingHeadingFocus = true;
    void this.load();
  }

  private setState(next: AdminState): void {
    this.state = next;
    if (!this.isConnected) return;
    this.render();
    // Focus the screen heading once the first load lands (#255), not on later re-renders: the
    // error's retry button or the announced content already keep the keyboard where it was.
    if (next.kind !== 'loading' && this.pendingHeadingFocus) {
      this.pendingHeadingFocus = false;
      this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    }
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.admin;
    const announcer = el('p', 'at-visually-hidden');
    announcer.setAttribute('role', 'status');
    this.announcer = announcer;
    this.replaceChildren(this.band(copy), this.main(copy), announcer);
  }

  /** Announces the finished load, and the empty platform as the reason there are no rows. */
  private announceFinished(copy: Copy | undefined, overview: AdminOverviewDto): void {
    if (!copy) return;
    const updated = copy.updatedAt(DATE_TIME.format(new Date(overview.generatedAt)));
    this.announce(
      overview.stores.length > 0 ? updated : `${copy.stores.emptyTitle}. ${copy.stores.emptyBody}`,
    );
  }

  private announce(text: string): void {
    if (this.announcer) this.announcer.textContent = text;
  }

  private band(copy: Copy): HTMLElement {
    const context = this.context;
    const actions: HTMLElement[] = [];
    if (context) actions.push(createMenuTrigger(context.strings, context.openMenu));
    return createBand({
      appName: context?.strings.app.name ?? '',
      className: 'admin__band',
      actions,
      title: copy.heading,
      lede: copy.lede,
    });
  }

  private main(copy: Copy): HTMLElement {
    const content = el('div', 'admin__content');
    if (this.state.kind === 'loading') {
      // `aria-busy` marks the area whose content is still coming; the skeleton is decorative.
      content.setAttribute('aria-busy', 'true');
      content.append(this.loadingBody(copy));
    } else if (this.state.kind === 'error') {
      content.append(this.errorBody(copy, this.state.error));
    } else {
      content.append(this.readyBody(copy, this.state.overview));
    }
    return content;
  }

  /* ---------- Loading ---------- */

  private loadingBody(copy: Copy): HTMLElement {
    const wrapper = el('div', 'admin__stack');
    wrapper.append(el('p', 'admin__loading', copy.loading));
    const skeleton = el('div', 'admin__stack');
    skeleton.setAttribute('aria-hidden', 'true');
    skeleton.append(this.skeletonCard(['title', 'amount', 'line', 'line']));
    skeleton.append(this.skeletonCard(['title', 'line', 'line']));
    wrapper.append(skeleton);
    return wrapper;
  }

  private skeletonCard(shapes: readonly ('title' | 'amount' | 'line')[]): HTMLElement {
    const card = el('div', 'at-surface admin__skeleton');
    for (const shape of shapes) {
      card.append(el('span', `at-skeleton admin__skeleton-line admin__skeleton-line--${shape}`));
    }
    return card;
  }

  /* ---------- The overview ---------- */

  private readyBody(copy: Copy, overview: AdminOverviewDto): HTMLElement {
    const wrapper = el('div', 'admin__stack');
    wrapper.append(this.meta(copy, overview), this.summary(copy, overview.totals));
    wrapper.append(this.storesSection(copy, overview.stores));
    return wrapper;
  }

  /** The window the numbers cover and when the API built them: never implies "all time". */
  private meta(copy: Copy, overview: AdminOverviewDto): HTMLElement {
    const meta = el('div', 'admin__meta');
    const from = DAY.format(new Date(overview.from));
    const to = DAY.format(new Date(overview.to));
    meta.append(
      el('p', 'admin__window', copy.window(from, to)),
      el('p', 'admin__freshness', copy.updatedAt(DATE_TIME.format(new Date(overview.generatedAt)))),
    );
    return meta;
  }

  private summary(copy: Copy, totals: AdminTotalsDto): HTMLElement {
    const section = el('section', 'at-surface admin__summary');
    const heading = el('h2', 'admin__section-title', copy.totals.heading);
    heading.tabIndex = -1;
    section.append(heading, el('p', 'admin__section-body', copy.totals.lede));

    const sales = el('div', 'admin__sales');
    sales.append(
      el('p', 'admin__eyebrow', copy.totals.sales),
      el('p', 'admin__amount', formatMoney(totals.real.salesCentavos)),
    );

    // Demonstration money is shown apart and never added to the real figure (#300): the panel
    // must not present simulated sales as platform activity.
    const demonstration = el('p', 'admin__demonstration');
    demonstration.append(
      el('span', 'admin__demonstration-label', copy.totals.demonstration),
      el(
        'span',
        'admin__demonstration-value',
        copy.totals.demonstrationLine(
          formatMoney(totals.demonstration.salesCentavos),
          totals.demonstration.transactions,
          totals.demonstration.checks.total,
        ),
      ),
    );

    const stats = el('dl', 'admin__stats');
    stats.append(
      this.stat(counts.format(totals.stores), copy.totals.stores),
      this.stat(counts.format(totals.real.transactions), copy.totals.transactions),
      this.stat(counts.format(totals.real.checks.total), copy.totals.checks),
    );
    section.append(sales, demonstration, stats, this.accounts(copy, totals));

    return section;
  }

  /** One label/value pair; the visible label is the term and the value the description. */
  private stat(value: string, label: string): HTMLElement {
    const row = el('div', 'admin__stat');
    row.append(el('dt', undefined, label), el('dd', undefined, value));
    return row;
  }

  private accounts(copy: Copy, totals: AdminTotalsDto): HTMLElement {
    const accounts = el('div', 'admin__accounts');
    accounts.append(
      el('h3', 'admin__accounts-title', copy.totals.accounts),
      el('p', 'admin__accounts-lede', copy.totals.accountsLede),
    );
    const grid = el('dl', 'admin__accounts-grid');
    grid.append(
      this.account(copy.roles.sellers, totals.accounts.sellers),
      this.account(copy.roles.buyers, totals.accounts.buyers),
      this.account(copy.roles.reviewers, totals.accounts.reviewers),
      this.account(copy.roles.admins, totals.accounts.admins),
    );
    accounts.append(grid);
    return accounts;
  }

  private account(label: string, value: number): HTMLElement {
    const row = el('div', 'admin__account');
    row.append(el('dt', undefined, label), el('dd', undefined, counts.format(value)));
    return row;
  }

  /* ---------- Stores ---------- */

  private storesSection(copy: Copy, stores: readonly AdminStoreDto[]): HTMLElement {
    const section = el('section', 'admin__stores-section');
    const heading = el('h2', 'admin__section-title', copy.stores.heading);
    heading.tabIndex = -1;
    section.append(heading, el('p', 'admin__section-body', copy.stores.lede));
    if (stores.length === 0) {
      section.append(this.emptyBody(copy));
      return section;
    }
    const list = el('ul', 'admin__store-list');
    // `display: grid` + `list-style: none` drop list semantics in Safari; restore them.
    list.setAttribute('role', 'list');
    for (const store of stores) list.append(this.storeCard(copy, store));
    section.append(list);
    return section;
  }

  private storeCard(copy: Copy, store: AdminStoreDto): HTMLElement {
    const item = el('li', 'at-surface admin__store');

    const top = el('div', 'admin__store-top');
    top.append(el('h3', 'admin__store-name', store.name));
    // The seed's store is fictional: label it once, visibly, at the top of its card (#108).
    if (store.demoData) {
      const badge = el('span', 'at-badge admin__store-demo');
      badge.append(icon('info'), copy.stores.demoData);
      top.append(badge);
    }
    item.append(top);
    if (store.branch !== null && store.branch.length > 0) {
      item.append(el('p', 'admin__store-branch', store.branch));
    }
    item.append(this.owner(copy, store), this.facts(copy, store));
    return item;
  }

  private owner(copy: Copy, store: AdminStoreDto): HTMLElement {
    const owner = el('div', 'admin__owner');
    owner.append(el('span', 'admin__owner-label', copy.stores.owner));
    owner.append(el('span', 'admin__owner-name', store.owner?.name ?? copy.stores.noOwner));
    if (store.owner) owner.append(el('span', 'admin__owner-email', store.owner.email));
    return owner;
  }

  private facts(copy: Copy, store: AdminStoreDto): HTMLElement {
    const facts = el('dl', 'admin__facts');
    facts.append(
      this.fact(store.entryCode, copy.stores.entryCode),
      this.fact(
        store.paymentMode === 'live' ? copy.stores.live : copy.stores.simulated,
        copy.stores.paymentMode,
      ),
      this.fact(formatMoney(store.salesCentavos), copy.stores.sales),
      this.fact(counts.format(store.transactions), copy.stores.transactions),
      this.fact(counts.format(store.checks.total), copy.stores.checks),
      this.fact(copy.stores.differences(store.checks.mismatch), copy.stores.differencesLabel),
    );
    return facts;
  }

  private fact(value: string, label: string): HTMLElement {
    const row = el('div', 'admin__fact');
    row.append(el('dt', undefined, label), el('dd', undefined, value));
    return row;
  }

  /** A platform with no stores yet: what happened and what happens next, never an error. */
  private emptyBody(copy: Copy): HTMLElement {
    const card = el('div', 'at-surface at-empty admin__empty');
    const badge = el('span', 'at-empty__icon');
    badge.append(icon('store'));
    const heading = el('h3', 'admin__empty-title', copy.stores.emptyTitle);
    heading.tabIndex = -1;
    card.append(badge, heading, el('p', 'at-empty__body', copy.stores.emptyBody));
    return card;
  }

  /* ---------- Errors ---------- */

  /** A load failure, rendered by the shared error state (ADR-0015). */
  private errorBody(copy: Copy, error: AppError): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const offline = error.kind === 'offline';
    const forbidden = error.code === 'forbidden';
    const detail = offline
      ? copy.errors.offline
      : forbidden
        ? copy.errors.forbidden
        : copy.errors.unavailable;
    const retry: ErrorAction = { label: copy.retry, recovery: { kind: 'retry' }, primary: true };
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.admin : location.pathname,
      at: new Date(),
      online: this.context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy: detail,
      icon: (offline ? 'offline' : forbidden ? 'shield' : 'warning') as ErrorIcon,
      // A wrong role cannot be fixed by asking again: the shared copy explains how to enter.
      actions: forbidden ? [] : [retry],
    });
    const panel = renderErrorState(
      presentation,
      { onRetry: () => this.retry() },
      {
        headingLevel: 2,
        retryOnOnline: offline,
        showSupport: !offline && !forbidden,
      },
    );
    panel.classList.add('admin__error');
    return panel;
  }
}
