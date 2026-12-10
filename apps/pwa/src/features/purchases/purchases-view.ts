import type { BuyerPurchaseDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import { presentError, renderErrorState, type AppError, type ErrorAction } from '../../app/errors';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { announce, createBand, el, icon } from '../../ui';
import { formatPaidAt, statusClass, statusLabel } from './purchases-state';
import { PurchasesService } from './purchases.service';

type Copy = ViewContext['strings']['purchases'];

/** How many skeleton rows a page-sized wait paints (the shape of what is coming). */
const SKELETON_ROWS = 3;

/**
 * `/compras` — the signed-in buyer's paid purchases (#343), newest first. The cart belongs to the
 * device; the history belongs to the account and is read from the API one page at a time, so it
 * survives the visit, the reload and the exit. Nothing here is priced or counted on the device.
 */
export class PurchasesView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: PurchasesService | null = null;
  private purchases: readonly BuyerPurchaseDto[] = [];
  private nextCursor: string | null = null;
  private failure: AppError | null = null;
  private loading = true;
  private loadingMore = false;
  /** Monotonic id so a slow response cannot overwrite a newer retry's answer. */
  private request = 0;

  private content!: HTMLElement;
  private loadingNote!: HTMLElement;
  private skeletons!: HTMLElement;
  private problem!: HTMLElement;
  private list!: HTMLUListElement;
  private empty!: HTMLElement;
  private more!: HTMLButtonElement;
  private announcer!: HTMLElement;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('purchases', 'at-screen');
    this.service = new PurchasesService(context.services);
    const copy = context.strings.purchases;
    this.renderShell(copy);
    void this.load();
  }

  disconnectedCallback(): void {
    // An answer that lands after the screen is gone must not paint anything.
    this.request += 1;
  }

  // ---------------------------------------------------------------- data

  private async load(): Promise<void> {
    const service = this.service;
    if (!service) return;
    const request = ++this.request;
    const copy = this.context?.strings.purchases;
    this.loading = true;
    this.failure = null;
    this.render();
    if (!copy) return;

    const result = await service.list();
    if (!this.isConnected || request !== this.request) return;
    this.loading = false;
    if (!result.ok) {
      if (result.error === 'session') return this.goSignIn();
      this.failure = result.failure;
      this.render();
      return;
    }
    this.purchases = result.page.purchases;
    this.nextCursor = result.page.nextCursor;
    this.render();
    this.announce(
      this.purchases.length === 0 ? copy.empty.title : copy.announcer.loaded(this.purchases.length),
    );
  }

  /** "Ver más" reads the next page with the cursor the API returned; it never guesses a page. */
  private async loadMore(): Promise<void> {
    const service = this.service;
    const copy = this.context?.strings.purchases;
    const cursor = this.nextCursor;
    if (!service || !copy || cursor === null || this.loadingMore) return;
    this.loadingMore = true;
    this.render();
    const result = await service.list(cursor);
    if (!this.isConnected) return;
    this.loadingMore = false;
    if (!result.ok) {
      if (result.error === 'session') return this.goSignIn();
      this.failure = result.failure;
      this.render();
      return;
    }
    this.purchases = [...this.purchases, ...result.page.purchases];
    this.nextCursor = result.page.nextCursor;
    this.render();
    this.announce(copy.announcer.more(result.page.purchases.length));
  }

  private goSignIn(): void {
    const back = encodeURIComponent(PATHS.purchases);
    void this.context?.navigate(`${PATHS.access}?motivo=sesion&volver=${back}`, { replace: true });
  }

  // ---------------------------------------------------------------- rendering

  private renderShell(copy: Copy): void {
    const context = this.context;
    this.content = el('div', 'purchases__content');
    this.loadingNote = el('p', 'purchases__loading', copy.loading);
    this.skeletons = el('div', 'at-surface purchases__skeletons');
    this.skeletons.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < SKELETON_ROWS; index += 1) {
      const row = el('div', 'purchases__skeleton');
      row.append(el('span', 'at-skeleton purchases__skeleton-line'));
      this.skeletons.append(row);
    }
    this.problem = el('div', 'purchases__problem');
    this.list = el('ul', 'at-list at-surface purchases__list');
    this.list.setAttribute('aria-label', copy.heading);
    this.empty = this.emptySection(copy);
    this.more = el('button', 'at-button at-button--secondary at-button--block purchases__more', copy.more);
    this.more.type = 'button';
    this.more.addEventListener('click', () => void this.loadMore());
    this.content.append(this.loadingNote, this.skeletons, this.problem, this.list, this.empty, this.more);

    this.announcer = el('p', 'at-visually-hidden');
    this.announcer.setAttribute('role', 'status');

    const menu = context ? createMenuTrigger(context.strings, context.openMenu) : null;
    const band = createBand({
      appName: context?.strings.app.name ?? '',
      className: 'purchases__band',
      actions: menu ? [menu] : [],
      title: copy.heading,
    });
    this.replaceChildren(band, this.content, this.announcer);
  }

  private render(): void {
    const copy = this.context?.strings.purchases;
    if (!copy) return;
    this.renderProblem(copy);
    const empty = this.purchases.length === 0 && !this.loading && this.failure === null;
    this.loadingNote.hidden = !this.loading;
    this.skeletons.hidden = !this.loading;
    this.content.setAttribute('aria-busy', this.loading ? 'true' : 'false');
    this.list.hidden = this.loading || empty || this.failure !== null;
    this.empty.hidden = !empty;
    this.more.hidden = this.nextCursor === null || this.loading || empty || this.failure !== null;
    this.more.disabled = this.loadingMore;
    this.more.textContent = this.loadingMore ? copy.loadingMore : copy.more;
    if (this.loadingMore) this.more.setAttribute('aria-busy', 'true');
    else this.more.removeAttribute('aria-busy');
    if (!this.list.hidden)
      this.list.replaceChildren(...this.purchases.map((purchase) => this.row(copy, purchase)));
  }

  private renderProblem(copy: Copy): void {
    if (this.failure === null) {
      this.problem.replaceChildren();
      this.problem.hidden = true;
      return;
    }
    this.problem.hidden = false;
    const offline = this.failure.kind === 'offline';
    const errorCopy = offline ? copy.errors.offline : copy.errors.unavailable;
    const actions: readonly ErrorAction[] = [
      { label: errorCopy.action, recovery: { kind: 'retry' }, primary: true },
    ];
    const strings = this.context?.strings;
    if (!strings) return;
    const presentation = presentError(this.failure, {
      strings,
      route: typeof location === 'undefined' ? PATHS.purchases : location.pathname,
      at: new Date(),
      online: this.context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy: errorCopy,
      icon: offline ? 'offline' : 'warning',
      actions,
    });
    this.problem.replaceChildren(
      renderErrorState(
        presentation,
        {
          onRetry: () => {
            this.failure = null;
            this.render();
            void this.load();
          },
          onNavigate: (path) => void this.context?.navigate(path),
        },
        { headingLevel: 2, retryOnOnline: offline, showSupport: true },
      ),
    );
  }

  private row(copy: Copy, purchase: BuyerPurchaseDto): HTMLLIElement {
    const item = el('li');
    const link = el('a', 'at-row purchases__purchase');
    link.href = PATHS.purchaseDetail(purchase.checkoutId);
    const lead = el('span', 'at-row__lead');
    lead.append(icon('receipt'));

    const body = el('span', 'at-row__body');
    const title = el('span', 'at-row__title', purchase.storeName);
    const meta = el(
      'span',
      'at-row__meta purchases__date',
      copy.whenItems(formatPaidAt(purchase.paidAt), purchase.itemCount),
    );
    const badge = el('span', `${statusClass(purchase.receiptStatus)} purchases__status`);
    badge.textContent = statusLabel(purchase.receiptStatus, copy.status);
    body.append(title, meta, badge);

    const trail = el('span', 'at-row__trail purchases__trail');
    const total = el('at-price');
    total.setAttribute('centavos', String(purchase.totalCentavos));
    trail.append(total, icon('caret-right'));
    link.append(lead, body, trail);
    item.append(link);
    return item;
  }

  private emptySection(copy: Copy): HTMLElement {
    const section = el('section', 'at-empty purchases__empty');
    const badge = el('span', 'at-empty__icon');
    badge.append(icon('receipt'));
    const action = el('a', 'at-button at-button--secondary', copy.empty.action);
    action.href = PATHS.home;
    section.append(badge, el('h2', '', copy.empty.title), el('p', 'at-empty__body', copy.empty.body), action);
    return section;
  }

  private announce(text: string): void {
    announce(this.announcer, text);
  }
}
