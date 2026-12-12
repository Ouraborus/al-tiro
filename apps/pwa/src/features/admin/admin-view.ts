import type {
  AdminAccountsDto,
  AdminAccountStoreDto,
  AdminOverviewDto,
  AdminReviewerAccountDto,
  AdminSellerAccountDto,
  AdminStoreDto,
  AdminTotalsDto,
} from '@al-tiro/contracts';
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
import { createBand, createField, formatMoney, el, icon } from '../../ui';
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
/** `5 ene 2026`: when a seller account was created (the reviewer's date is not part of #344). */
const ACCOUNT_DAY = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

type AdminState =
  /** The overview and the account directory are being read from the API together. */
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'ready';
      readonly overview: AdminOverviewDto;
      readonly accounts: AdminAccountsDto;
    }
  /** The overview or the directory could not be loaded: the shared error system offers the way out. */
  | { readonly kind: 'error'; readonly error: AppError };

/**
 * The filter's normal form: trimming, lowercasing and dropping diacritics, so "revision" finds
 * "Revisión" and a typed name without accents finds the stored one. Done on the device, never by
 * the API: the directory is already loaded and the filter must answer on every keystroke.
 */
const normalizeFilter = (value: string): string =>
  value
    .trim()
    .toLocaleLowerCase('es-MX')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/**
 * `/admin`: the platform's read-only overview for an admin account (ADR-0020). One request paints
 * the window, the platform totals (stores, sales, purchases, exit checks, accounts per role) and
 * one card per store with its owner, entry code, payment mode and numbers.
 *
 * Under it, the account directory (#344) answers the support question "who works where": every
 * seller with its stores and every reviewer with the seller that employs it and the stores it may
 * verify in. One text filter narrows both lists by name or email; it runs on the device, so it
 * never sends a shopper's or a seller's search to the API.
 *
 * The one write is archiving a store for support (#385), behind a confirmation that asks why;
 * nothing else mutates a store, an account or a payment. The window and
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
  /** The client-side filter; the input's value is the source of truth while it is on screen. */
  private filter = '';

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
    this.filter = '';
    this.setState({ kind: 'loading' });

    // The directory is not a second screen: it is part of the same read, so one load paints the
    // whole admin view and one retry re-reads both halves.
    const [overview, accounts] = await Promise.all([service.overview(), service.accounts()]);
    if (!this.isConnected || request !== this.request) return;
    if (!overview.ok || !accounts.ok) {
      const failure = !overview.ok ? overview : accounts;
      if (!failure.ok && failure.error === 'session') {
        const back = encodeURIComponent(PATHS.admin);
        void this.context?.navigate(`${PATHS.access}?motivo=sesion&volver=${back}`, { replace: true });
        return;
      }
      if (!failure.ok) this.setState({ kind: 'error', error: failure.failure });
      return;
    }
    this.setState({ kind: 'ready', overview: overview.overview, accounts: accounts.accounts });
    this.announceFinished(this.context?.strings.admin, overview.overview);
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
      content.append(this.readyBody(copy, this.state.overview, this.state.accounts));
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

  private readyBody(copy: Copy, overview: AdminOverviewDto, accounts: AdminAccountsDto): HTMLElement {
    const wrapper = el('div', 'admin__stack');
    wrapper.append(this.meta(copy, overview), this.summary(copy, overview.totals));
    wrapper.append(this.storesSection(copy, overview.stores));
    wrapper.append(this.accountsDirectory(copy, accounts));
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

    // A live store's simulated payments are reported here, apart from every real number (#397).
    if (totals.simulated.transactions > 0) {
      const simulated = el('p', 'admin__simulated');
      simulated.append(
        el('span', 'admin__demonstration-label', copy.totals.simulated),
        el(
          'span',
          'admin__demonstration-value',
          copy.totals.simulatedLine(
            formatMoney(totals.simulated.salesCentavos),
            totals.simulated.transactions,
          ),
        ),
      );
      section.append(simulated);
    }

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
    // Archived stores (#385) go last: the live ones are what support looks at first.
    const ordered = [...stores].sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null));
    for (const store of ordered) list.append(this.storeCard(copy, store));
    section.append(list);
    return section;
  }

  private storeCard(copy: Copy, store: AdminStoreDto): HTMLElement {
    const item = el('li', 'at-surface admin__store');
    item.dataset['storeId'] = store.id;
    if (store.archivedAt !== null) item.classList.add('admin__store--archived');

    const top = el('div', 'admin__store-top');
    top.append(el('h3', 'admin__store-name', store.name));
    // The seed's store is fictional: label it once, visibly, at the top of its card (#108).
    if (store.demoData) {
      const badge = el('span', 'at-badge admin__store-demo');
      badge.append(icon('info'), copy.stores.demoData);
      top.append(badge);
    }
    if (store.archivedAt !== null) {
      const badge = el('span', 'at-badge admin__store-archived', copy.stores.archived);
      top.append(badge);
    }
    item.append(top);
    if (store.branch !== null && store.branch.length > 0) {
      item.append(el('p', 'admin__store-branch', store.branch));
    }
    item.append(this.owner(copy, store), this.facts(copy, store));
    if (store.archivedAt !== null) {
      const date = new Date(store.archivedAt).toLocaleDateString('es-MX', { dateStyle: 'medium' });
      item.append(el('p', 'admin__store-archived-on', copy.stores.archivedOn(date)));
    } else if (!store.demoData) {
      // The seeded demonstration store stays: it is the judges' sandbox.
      const archive = el(
        'button',
        'at-button at-button--secondary admin__store-archive',
        copy.stores.archive,
      );
      archive.type = 'button';
      archive.setAttribute('aria-label', copy.stores.archiveLabel(store.name));
      archive.addEventListener('click', () => this.openArchiveSheet(copy, store));
      item.append(archive);
    }
    return item;
  }

  /** Asks why before archiving (#385): the reason is kept with the store. */
  private openArchiveSheet(copy: Copy, store: AdminStoreDto): void {
    const strings = copy.archive;
    const sheet = document.createElement('at-bottom-sheet') as HTMLElement & {
      show(): void;
      close(): void;
    };
    const dialog = document.createElement('dialog');
    dialog.className = 'admin__sheet';
    const titleId = `admin-archive-${store.id}-title`;
    dialog.setAttribute('aria-labelledby', titleId);
    const heading = el('h2', 'admin__sheet-title', strings.title(store.name));
    heading.id = titleId;

    const form = el('form', 'admin__sheet-form');
    form.noValidate = true;
    const field = createField({
      id: `admin-archive-${store.id}-reason`,
      type: 'text',
      label: strings.reason,
      hint: strings.reasonHint,
      name: 'reason',
      autocomplete: 'off',
      maxLength: 200,
      error: true,
    });
    field.error.hidden = true;
    const setError = (message: string | null): void => {
      field.error.textContent = message ?? '';
      field.error.hidden = message === null;
      if (message === null) field.input.removeAttribute('aria-invalid');
      else field.input.setAttribute('aria-invalid', 'true');
    };
    const failure = el('p', 'admin__sheet-error');
    failure.setAttribute('role', 'status');
    failure.hidden = true;

    const confirm = el('button', 'at-button at-button--danger at-button--block', strings.confirm);
    confirm.type = 'submit';
    const cancel = el('button', 'at-button at-button--secondary at-button--block', strings.cancel);
    cancel.type = 'button';

    const close = (): void => {
      sheet.close();
      sheet.remove();
    };
    cancel.addEventListener('click', close);
    dialog.addEventListener('close', () => sheet.remove());

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const reason = field.input.value.trim();
      if (reason.length < 3 || reason.length > 200) {
        setError(strings.reasonError);
        field.input.focus();
        return;
      }
      setError(null);
      confirm.disabled = true;
      confirm.setAttribute('aria-busy', 'true');
      void this.archive(store, reason, { close, failure, confirm, copy });
    });

    form.append(field.field, failure, confirm, cancel);
    dialog.append(heading, el('p', 'admin__sheet-body', strings.body), form);
    sheet.append(dialog);
    this.append(sheet);
    sheet.show();
    // A destructive confirmation never lands on the destructive action.
    field.input.focus({ preventScroll: true });
  }

  private async archive(
    store: AdminStoreDto,
    reason: string,
    sheet: {
      readonly close: () => void;
      readonly failure: HTMLElement;
      readonly confirm: HTMLButtonElement;
      readonly copy: Copy;
    },
  ): Promise<void> {
    const service = this.service;
    if (!service) return;
    const result = await service.archiveStore(store.id, reason);
    if (!result.ok && result.error === 'session') {
      sheet.close();
      const back = encodeURIComponent(PATHS.admin);
      void this.context?.navigate(`${PATHS.access}?motivo=sesion&volver=${back}`, { replace: true });
      return;
    }
    if (!result.ok) {
      sheet.confirm.disabled = false;
      sheet.confirm.removeAttribute('aria-busy');
      sheet.failure.hidden = false;
      sheet.failure.textContent = sheet.copy.archive.failed;
      return;
    }
    sheet.close();
    await this.load();
    this.announce(sheet.copy.archive.done(store.name));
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

  /* ---------- Account directory (#344) ---------- */

  /** The two read-only lists support works with, under the overview, and the filter for both. */
  private accountsDirectory(copy: Copy, accounts: AdminAccountsDto): HTMLElement {
    const wrapper = el('div', 'admin__accounts-directory');
    wrapper.append(
      this.accountsFilter(copy),
      this.sellersSection(copy, accounts.sellers, accounts.buyers.count),
      this.reviewersSection(copy, accounts.sellers, accounts.reviewers),
    );
    return wrapper;
  }

  /**
   * One `<search>` landmark with a labelled input: the filter answers while the admin types and
   * never submits. The result count is a polite status, so a screen reader knows what changed.
   */
  private accountsFilter(copy: Copy): HTMLElement {
    const search = el('search', 'admin__accounts-search');
    search.setAttribute('aria-label', copy.accounts.searchLabel);
    const { field, input } = createField({
      id: 'admin-accounts-filter',
      name: 'account-filter',
      type: 'search',
      label: copy.accounts.filterLabel,
      autocomplete: 'off',
      autocorrect: 'off',
      autocapitalize: 'none',
      spellcheck: false,
      enterKeyHint: 'search',
    });
    input.value = this.filter;
    input.addEventListener('input', () => {
      this.filter = input.value;
      this.applyFilter();
    });

    const status = el('p', 'admin__filter-status');
    status.setAttribute('role', 'status');
    search.append(field, status);
    return search;
  }

  /** Every seller, with the stores it owns and when the account was created. */
  private sellersSection(
    copy: Copy,
    sellers: readonly AdminSellerAccountDto[],
    buyerCount: number,
  ): HTMLElement {
    const section = el('section', 'admin__accounts-sellers');
    const heading = el('h2', 'admin__section-title', copy.accounts.sellers.heading);
    heading.tabIndex = -1;
    section.append(
      heading,
      el('p', 'admin__section-body', copy.accounts.sellers.lede),
      // Buyers are only a count (#344): no shopper data appears in the directory.
      el('p', 'admin__buyers', copy.accounts.sellers.buyers(buyerCount)),
    );
    if (sellers.length === 0) {
      section.append(
        this.directoryEmpty(copy.accounts.sellers.emptyTitle, copy.accounts.sellers.emptyBody, 'store'),
      );
      return section;
    }
    const list = el('ul', 'admin__seller-list');
    // `display: grid` + `list-style: none` drop list semantics in Safari; restore them.
    list.setAttribute('role', 'list');
    for (const seller of sellers) list.append(this.sellerCard(copy, seller));
    section.append(list, this.noMatch(copy.accounts.sellers.noMatch, 'sellers'));
    return section;
  }

  private sellerCard(copy: Copy, seller: AdminSellerAccountDto): HTMLElement {
    const item = el('li', 'at-surface admin__seller');
    item.dataset['search'] = `${seller.name} ${seller.email}`;
    item.append(
      el('h3', 'admin__seller-name', seller.name),
      el('p', 'admin__seller-email', seller.email),
      el(
        'p',
        'admin__seller-date',
        copy.accounts.sellers.createdAt(ACCOUNT_DAY.format(new Date(seller.createdAt))),
      ),
      el('p', 'admin__seller-stores-label', copy.accounts.sellers.storesLabel),
    );
    if (seller.stores.length === 0) {
      item.append(el('p', 'admin__seller-no-stores', copy.accounts.sellers.noStores));
      return item;
    }
    const stores = el('ul', 'admin__seller-stores');
    stores.setAttribute('role', 'list');
    for (const store of seller.stores) stores.append(this.sellerStore(copy, store));
    item.append(stores);
    return item;
  }

  /** One store of a seller: the name, its entry code, how it charges and whether it is blocked. */
  private sellerStore(copy: Copy, store: AdminAccountStoreDto): HTMLElement {
    const item = el('li', 'admin__seller-store');
    const facts = el('p', 'admin__seller-store-facts');
    facts.append(
      el('span', 'admin__store-entry', `${copy.stores.entryCode}: ${store.entryCode}`),
      el(
        'span',
        'admin__store-mode',
        store.paymentMode === 'live' ? copy.stores.live : copy.stores.simulated,
      ),
    );
    item.append(el('span', 'admin__seller-store-name', store.name), facts);
    if (store.suspended) {
      item.append(
        el('span', 'at-badge at-badge--danger admin__store-suspended', copy.accounts.sellers.suspended),
      );
    }
    return item;
  }

  /** Every reviewer, with the seller that employs it and the stores it may verify in (#336). */
  private reviewersSection(
    copy: Copy,
    sellers: readonly AdminSellerAccountDto[],
    reviewers: readonly AdminReviewerAccountDto[],
  ): HTMLElement {
    const section = el('section', 'admin__accounts-reviewers');
    const heading = el('h2', 'admin__section-title', copy.accounts.reviewers.heading);
    heading.tabIndex = -1;
    section.append(heading, el('p', 'admin__section-body', copy.accounts.reviewers.lede));
    if (reviewers.length === 0) {
      section.append(
        this.directoryEmpty(copy.accounts.reviewers.emptyTitle, copy.accounts.reviewers.emptyBody, 'user'),
      );
      return section;
    }
    // The employer is listed as a seller, so the directory resolves its name without a second query.
    const employerNames = new Map(sellers.map((seller) => [seller.id, seller.name]));
    const list = el('ul', 'admin__reviewer-list');
    list.setAttribute('role', 'list');
    for (const reviewer of reviewers) list.append(this.reviewerCard(copy, reviewer, employerNames));
    section.append(list, this.noMatch(copy.accounts.reviewers.noMatch, 'reviewers'));
    return section;
  }

  private reviewerCard(
    copy: Copy,
    reviewer: AdminReviewerAccountDto,
    employerNames: ReadonlyMap<string, string>,
  ): HTMLElement {
    const item = el('li', 'at-surface admin__reviewer');
    item.dataset['search'] = `${reviewer.name} ${reviewer.email}`;
    const top = el('div', 'admin__reviewer-top');
    top.append(el('h3', 'admin__reviewer-name', reviewer.name));
    // A removed reviewer cannot sign in, but its row still explains why someone says so.
    if (reviewer.disabled) {
      top.append(
        el('span', 'at-badge at-badge--danger admin__reviewer-disabled', copy.accounts.reviewers.disabled),
      );
    }
    const employer = el('p', 'admin__reviewer-employer');
    employer.append(
      el('span', 'admin__reviewer-employer-label', copy.accounts.reviewers.employer),
      el('span', 'admin__reviewer-employer-name', this.employerName(copy, reviewer, employerNames)),
    );
    item.append(top, el('p', 'admin__reviewer-email', reviewer.email), employer);
    item.append(el('p', 'admin__reviewer-stores-label', copy.accounts.reviewers.storesLabel));
    if (reviewer.stores.length === 0) {
      item.append(el('p', 'admin__reviewer-no-stores', copy.accounts.reviewers.noStores));
      return item;
    }
    const stores = el('ul', 'admin__reviewer-stores');
    stores.setAttribute('role', 'list');
    for (const store of reviewer.stores) stores.append(el('li', 'admin__reviewer-store', store.name));
    item.append(stores);
    return item;
  }

  /** The employer's name, `Sin vendedor` for a legacy row or an employer no longer listed. */
  private employerName(
    copy: Copy,
    reviewer: AdminReviewerAccountDto,
    employerNames: ReadonlyMap<string, string>,
  ): string {
    if (reviewer.employerId === null) return copy.accounts.reviewers.noEmployer;
    return employerNames.get(reviewer.employerId) ?? copy.accounts.reviewers.noEmployer;
  }

  /** A directory with nothing in it yet: what happened and what creates the first row. */
  private directoryEmpty(title: string, body: string, iconName: string): HTMLElement {
    const card = el('div', 'at-surface at-empty admin__empty');
    const badge = el('span', 'at-empty__icon');
    badge.append(icon(iconName));
    const heading = el('h3', 'admin__empty-title', title);
    card.append(badge, heading, el('p', 'at-empty__body', body));
    return card;
  }

  /** The "nothing matches" line of one directory; hidden until a filter excludes every row. */
  private noMatch(text: string, kind: 'sellers' | 'reviewers'): HTMLElement {
    const message = el('p', `admin__accounts-empty admin__accounts-empty--${kind}`, text);
    message.hidden = true;
    return message;
  }

  /**
   * Narrows both directories on the device as the admin types: a row stays when its name or its
   * email contains the query (accents and case ignored). The API is never asked again.
   */
  private applyFilter(): void {
    const copy = this.context?.strings.admin;
    if (!copy) return;
    const query = normalizeFilter(this.filter);
    const matches = (row: HTMLElement): boolean =>
      query.length === 0 || normalizeFilter(row.dataset['search'] ?? '').includes(query);

    const sellers = [...this.querySelectorAll<HTMLElement>('.admin__seller')];
    const reviewers = [...this.querySelectorAll<HTMLElement>('.admin__reviewer')];
    for (const row of [...sellers, ...reviewers]) row.hidden = !matches(row);
    const visibleSellers = sellers.filter((row) => !row.hidden).length;
    const visibleReviewers = reviewers.filter((row) => !row.hidden).length;

    this.toggleNoMatch('.admin__accounts-empty--sellers', sellers.length > 0 && visibleSellers === 0);
    this.toggleNoMatch('.admin__accounts-empty--reviewers', reviewers.length > 0 && visibleReviewers === 0);

    const status = this.querySelector<HTMLElement>('.admin__filter-status');
    if (status) {
      status.textContent =
        query.length === 0 ? '' : copy.accounts.filterStatus(visibleSellers, visibleReviewers);
    }
  }

  /** Shows or hides one directory's "nothing matches" line; `show` is false while rows exist. */
  private toggleNoMatch(selector: string, show: boolean): void {
    const message = this.querySelector<HTMLElement>(selector);
    if (message) message.hidden = !show;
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
