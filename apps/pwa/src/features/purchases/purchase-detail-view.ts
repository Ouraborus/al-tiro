import type { BuyerPurchaseDetailDto, CartLineDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import { presentError, renderErrorState, type AppError, type ErrorAction } from '../../app/errors';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { formatMoney, el, icon } from '../../ui';
import { formatPaidAt, formatWeight, statusClass, statusLabel } from './purchases-state';
import { PurchasesService } from './purchases.service';

type Copy = ViewContext['strings']['purchases'];

/** Where the receipt button stands while the device's current visit is checked. */
type ReceiptSlot = 'pending' | 'shown' | 'hidden';

/**
 * `/compras/:checkoutId` — one paid purchase (#343): the store, when it was paid, its receipt
 * status, the lines and the total that were paid. The receipt is only offered when this phone is
 * holding that same visit; a purchase read from another device is history, not an exit pass.
 */
export class PurchaseDetailView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: PurchasesService | null = null;
  private purchase: BuyerPurchaseDetailDto | null = null;
  private failure: AppError | null = null;
  private loading = true;
  /** Monotonic id so a retry's slow answer cannot replace a newer one. */
  private request = 0;
  private receiptSlot: ReceiptSlot = 'pending';

  private content!: HTMLElement;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('purchase-detail', 'at-screen');
    this.service = new PurchasesService(context.services);
    this.renderShell(context.strings.purchases);
    void this.load();
  }

  disconnectedCallback(): void {
    this.request += 1;
  }

  // ---------------------------------------------------------------- data

  private async load(): Promise<void> {
    const service = this.service;
    const copy = this.context?.strings.purchases;
    if (!service || !copy) return;
    const checkoutId = this.context?.params['checkoutId'] ?? '';
    const request = ++this.request;
    this.loading = true;
    this.failure = null;
    this.render();
    if (checkoutId === '') {
      this.loading = false;
      this.notFound(copy);
      return;
    }

    const result = await service.detail(checkoutId);
    if (!this.isConnected || request !== this.request) return;
    this.loading = false;
    if (!result.ok) {
      if (result.error === 'session') return this.goSignIn();
      if (result.failure.code === 'not-found') {
        this.notFound(copy);
        return;
      }
      this.failure = result.failure;
      this.render();
      return;
    }
    this.purchase = result.purchase;
    this.receiptSlot = result.purchase.receiptStatus === 'valid' ? 'pending' : 'hidden';
    this.render();
    void this.queryReceipt(copy, result.purchase, request);
  }

  /**
   * A valid receipt is only worth a button when `/comprobante` would actually open it: the device
   * must be holding the same visit. The check is a read of this phone's checkout, never a guess
   * from the dates, and a failure leaves the button out instead of offering a dead link.
   */
  private async queryReceipt(copy: Copy, purchase: BuyerPurchaseDetailDto, request: number): Promise<void> {
    const here = (await this.service?.receiptIsHere(purchase)) ?? false;
    if (!this.isConnected || request !== this.request) return;
    this.receiptSlot = here ? 'shown' : 'hidden';
    this.renderReceipt(copy);
  }

  private goSignIn(): void {
    const back = encodeURIComponent(PATHS.purchaseDetail(this.context?.params['checkoutId'] ?? ''));
    void this.context?.navigate(`${PATHS.access}?motivo=sesion&volver=${back}`, { replace: true });
  }

  // ---------------------------------------------------------------- rendering

  private renderShell(copy: Copy): void {
    const context = this.context;
    const band = el('header', 'at-band purchase-detail__band');
    const top = el('div', 'at-band__top');
    const back = el('a', 'at-icon-button purchase-detail__back');
    back.href = PATHS.purchases;
    back.setAttribute('aria-label', copy.detail.back);
    back.append(icon('arrow-left'));
    const actions = el('div', 'at-band__actions');
    if (context) actions.append(createMenuTrigger(context.strings, context.openMenu));
    top.append(back, actions);
    const body = el('div', 'at-band__body');
    const heading = el('h1', 'at-display', copy.detail.heading);
    heading.tabIndex = -1;
    body.append(heading);
    band.append(top, body);

    this.content = el('div', 'purchase-detail__content');
    this.replaceChildren(band, this.content);
  }

  private render(): void {
    const copy = this.context?.strings.purchases;
    if (!copy) return;
    if (this.loading) {
      this.content.setAttribute('aria-busy', 'true');
      const loading = el('div', 'purchase-detail__loading');
      loading.append(el('p', 'purchase-detail__loading-note', copy.detail.loading));
      const skeleton = el('div', 'at-surface purchase-detail__skeleton');
      skeleton.setAttribute('aria-hidden', 'true');
      skeleton.append(
        el('span', 'at-skeleton purchase-detail__skeleton-line'),
        el('span', 'at-skeleton purchase-detail__skeleton-line'),
        el('span', 'at-skeleton purchase-detail__skeleton-line'),
      );
      loading.append(skeleton);
      this.content.replaceChildren(loading);
      return;
    }
    this.content.setAttribute('aria-busy', 'false');
    if (this.failure !== null) {
      const offline = this.failure.kind === 'offline';
      const errorCopy = offline ? copy.detail.errors.offline : copy.detail.errors.unavailable;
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
      this.content.replaceChildren(
        renderErrorState(
          presentation,
          {
            onRetry: () => void this.load(),
            onNavigate: (path) => void this.context?.navigate(path),
          },
          { headingLevel: 2, retryOnOnline: offline, showSupport: true },
        ),
      );
      return;
    }
    const purchase = this.purchase;
    if (!purchase) return;
    this.content.replaceChildren(this.summary(copy, purchase), this.lines(copy, purchase));
    this.renderReceipt(copy);
  }

  private summary(copy: Copy, purchase: BuyerPurchaseDetailDto): HTMLElement {
    const section = el('section', 'at-surface purchase-detail__summary');
    const store = el('h2', 'purchase-detail__store', purchase.storeName);
    const when = el('p', 'purchase-detail__when', copy.detail.paidAt(formatPaidAt(purchase.paidAt)));
    const status = el('span', `${statusClass(purchase.receiptStatus)} purchase-detail__status`);
    status.textContent = statusLabel(purchase.receiptStatus, copy.status);
    const total = el('div', 'purchase-detail__total');
    const totalLabel = el('span', 'at-eyebrow', copy.total);
    const amount = el('at-price');
    amount.setAttribute('centavos', String(purchase.totalCentavos));
    amount.setAttribute('size', 'lg');
    total.append(totalLabel, amount);
    section.append(store, when, status, total);
    return section;
  }

  private lines(copy: Copy, purchase: BuyerPurchaseDetailDto): HTMLElement {
    const section = el('section', 'purchase-detail__items');
    section.append(el('h2', 'purchase-detail__items-heading', copy.detail.itemsHeading));
    const list = el('ul', 'at-list at-surface purchase-detail__lines');
    list.setAttribute('aria-label', copy.detail.itemsHeading);
    for (const line of purchase.lines) list.append(this.line(copy, line));
    section.append(list);
    return section;
  }

  private line(copy: Copy, line: CartLineDto): HTMLLIElement {
    const item = el('li', 'at-row purchase-detail__line');
    const lead = el('span', `at-row__lead${line.kind === 'weighed' ? ' at-row__lead--weighed' : ''}`);
    lead.append(icon(line.kind === 'weighed' ? 'scales' : 'basket'));
    const body = el('span', 'at-row__body');
    const meta =
      line.kind === 'unit'
        ? copy.detail.unitLine(line.quantity, formatMoney(line.unitPriceCentavos))
        : copy.detail.weighed(formatWeight(line.grams));
    body.append(el('span', 'at-row__title', line.name), el('span', 'at-row__meta', meta));
    const trail = el('span', 'at-row__trail');
    const amount = el('at-price');
    amount.setAttribute('centavos', String(line.totalCentavos));
    trail.append(amount);
    item.append(lead, body, trail);
    return item;
  }

  private renderReceipt(copy: Copy): void {
    const slot = el('div', 'purchase-detail__receipt-slot');
    slot.dataset['state'] = this.receiptSlot;
    if (this.receiptSlot === 'shown') {
      const link = el('a', 'at-button at-button--primary at-button--block purchase-detail__receipt');
      link.href = PATHS.receipt;
      link.append(el('span', '', copy.detail.receipt), icon('arrow-right'));
      slot.append(link);
    }
    const previous = this.content.querySelector('.purchase-detail__receipt-slot');
    if (previous) previous.replaceWith(slot);
    else this.content.append(slot);
  }

  /** The purchase cannot be read (or is not this buyer's): the history is the way out. */
  private notFound(copy: Copy): void {
    const section = el('section', 'at-empty purchase-not-found');
    const badge = el('span', 'at-empty__icon');
    badge.append(icon('receipt'));
    const title = el('h1', '', copy.detail.errors.notFound.title);
    title.tabIndex = -1;
    const action = el('a', 'at-button at-button--secondary', copy.detail.errors.notFound.action);
    action.href = PATHS.purchases;
    section.append(badge, title, el('p', 'at-empty__body', copy.detail.errors.notFound.body), action);
    this.replaceChildren(section);
    title.focus({ preventScroll: true });
  }
}
