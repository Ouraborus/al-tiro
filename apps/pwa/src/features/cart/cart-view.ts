import type { CartDto, CartLineDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import {
  apiError,
  appError,
  presentError,
  renderErrorState,
  type AppError,
  type ErrorAction,
  type ErrorCopy,
  type ErrorIcon,
} from '../../app/errors';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import {
  announce,
  announcer,
  createPriceSummary,
  el,
  formatMoney,
  icon,
  type AtQuantityStepper,
} from '../../ui';
import { formatWeight, payBlock, withoutLine, withQuantity, type PayBlock } from './cart-state';
import { CartService } from './cart.service';

type Copy = ViewContext['strings']['cart'];

/** Taps on the stepper are sent together once the shopper pauses. */
const QUANTITY_DEBOUNCE_MS = 400;
/** A removed line can be brought back for this long; then the removal is saved. */
const UNDO_MS = 5_000;

interface RowParts {
  readonly row: HTMLLIElement;
  readonly meta: HTMLElement;
  readonly price: HTMLElement;
  readonly stepper: AtQuantityStepper | null;
  readonly remove: HTMLButtonElement;
}

interface PendingRemoval {
  readonly line: CartLineDto;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * Screen 3 — cart (`/carrito`). Shoppers must trust the total before paying: every line, its
 * price and the total update at once, edits are saved in the background, a removal can be
 * undone, and paying is only offered when the server has the whole cart.
 */
export class CartView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: CartService | null = null;
  /** Last cart confirmed by the server (or the saved copy, when offline). */
  private confirmed: CartDto | null = null;
  private stale = false;
  /** The saved snapshot is on screen while the API answers: marked "Actualizando…" (#343). */
  private reconciling = false;
  private readonly quantities = new Map<string, { value: number; timer: ReturnType<typeof setTimeout> }>();
  private removal: PendingRemoval | null = null;
  private readonly rows = new Map<string, RowParts>();
  private cleanups: (() => void)[] = [];
  private cardTimer: ReturnType<typeof setTimeout> | undefined;

  private notices!: HTMLElement;
  private list!: HTMLUListElement;
  /** The three-row price breakdown (#330); hidden when the deployment applies no discount. */
  private priceSummary!: HTMLElement;
  private produce!: HTMLElement;
  private empty!: HTMLElement;
  private undoCard!: HTMLElement;
  private dock!: HTMLElement;
  private dockCount!: HTMLElement;
  private total!: HTMLElement;
  private payNote: HTMLElement | null = null;
  private payButton!: HTMLButtonElement;
  private announcer!: HTMLElement;
  /** A change the server refused: shown as a persistent state, never a disappearing card. */
  private failure: AppError | null = null;
  /** The checkout was paid: the cart is frozen and its receipt is the way out (#292). */
  private paid = false;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('cart', 'at-screen');
    this.service = new CartService(context.services);
    const copy = context.strings.cart;
    const session = this.service.session();
    if (!session) {
      this.renderNoSession(copy);
      return;
    }

    this.renderScreen(copy, session.store.name);
    // Paint the device snapshot at once: a reload or a lost connection never shows an empty cart.
    this.confirmed = this.service.savedCart() ?? session.cart;
    this.stale = !this.service.online;
    this.reconciling = this.service.online;
    this.update();

    const { bus } = context.services;
    // A reload or a closed tab does not disconnect the view: save waiting edits on the way out.
    const onPageHide = () => void this.flushEdits();
    window.addEventListener('pagehide', onPageHide);
    this.cleanups.push(
      () => window.removeEventListener('pagehide', onPageHide),
      bus.on('cart-changed', ({ cart }) => {
        this.confirmed = cart;
        this.update();
      }),
      bus.on('connectivity-changed', ({ online }) => {
        if (online) void this.refresh();
        else {
          this.stale = true;
          this.update();
        }
      }),
    );
    void this.refresh();
  }

  disconnectedCallback(): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    // Nothing the shopper did is lost by leaving: save what is still waiting.
    void this.flushEdits();
  }

  // ---------------------------------------------------------------- data

  private async refresh(): Promise<void> {
    const result = await this.service?.refresh();
    if (!result || !this.isConnected) return;
    // The API has answered (or the device is offline): the snapshot is no longer being updated.
    this.reconciling = false;
    if (result.kind === 'expired') {
      this.renderExpired();
      return;
    }
    if (result.kind === 'paid') {
      this.paid = true;
      this.failure = null;
      this.stale = false;
      this.confirmed = result.cart;
      this.update();
      return;
    }
    this.confirmed = result.cart;
    if (result.kind === 'ok') {
      this.failure = null;
      this.stale = result.stale;
    } else {
      // Keep the saved cart on screen, but say why the server copy could not be read.
      this.failure = result.error;
      this.stale = true;
    }
    this.update();
  }

  /** What the shopper sees: the confirmed cart plus edits not yet saved. */
  private displayed(): CartDto | null {
    if (!this.confirmed) return null;
    let cart = this.confirmed;
    for (const [key, { value }] of this.quantities) cart = withQuantity(cart, key, value);
    if (this.removal) cart = withoutLine(cart, this.removal.line.key);
    return cart;
  }

  private onQuantity(line: CartLineDto, value: number): void {
    if (!this.service?.online) {
      this.onProblem(apiError('network-unavailable'));
      this.update(); // puts the stepper back to the saved quantity
      return;
    }
    const pending = this.quantities.get(line.key);
    clearTimeout(pending?.timer);
    const timer = setTimeout(() => void this.saveQuantity(line.key), QUANTITY_DEBOUNCE_MS);
    this.quantities.set(line.key, { value, timer });
    this.update();
    const copy = this.context?.strings.cart;
    const cart = this.displayed();
    if (copy && cart)
      announce(this.announcer, copy.quantityChanged(line.name, value, formatMoney(cart.payableCentavos)));
  }

  private async saveQuantity(lineKey: string): Promise<void> {
    const pending = this.quantities.get(lineKey);
    if (!pending || !this.service) return;
    clearTimeout(pending.timer);
    const result = await this.service.setQuantity(lineKey, pending.value);
    // Only forget the edit if the shopper did not change it again meanwhile.
    if (this.quantities.get(lineKey) === pending) this.quantities.delete(lineKey);
    if (result.ok) this.confirmed = result.cart;
    else this.onProblem(result.error);
    if (this.isConnected) this.update();
  }

  private onRemove(line: CartLineDto): void {
    const copy = this.context?.strings.cart;
    if (!copy) return;
    if (!this.service?.online) {
      this.onProblem(apiError('network-unavailable'));
      return;
    }
    void this.commitRemoval(); // one undo at a time: the previous removal is saved now
    clearTimeout(this.quantities.get(line.key)?.timer);
    this.quantities.delete(line.key);
    this.removal = { line, timer: setTimeout(() => void this.commitRemoval(), UNDO_MS) };
    this.update();

    const undo = el('button', 'at-button at-button--ghost cart__undo-button');
    undo.type = 'button';
    undo.append(icon('undo'), el('span', '', copy.undo));
    undo.addEventListener('click', () => this.undoRemoval());
    this.showCard(copy.removed(line.name), undo);
    announce(this.announcer, copy.removed(line.name));
    // The row and its buttons are gone: keep keyboard users in the list.
    this.list.focus({ preventScroll: true });
  }

  private undoRemoval(): void {
    const copy = this.context?.strings.cart;
    const removal = this.removal;
    if (!removal || !copy) return;
    clearTimeout(removal.timer);
    this.removal = null;
    this.hideCard();
    this.update();
    announce(this.announcer, copy.restored(removal.line.name));
    this.rows.get(removal.line.key)?.remove.focus();
  }

  private async commitRemoval(): Promise<void> {
    const removal = this.removal;
    if (!removal || !this.service) return;
    clearTimeout(removal.timer);
    this.removal = null;
    if (this.isConnected) this.hideCard();
    const result = await this.service.remove(removal.line.key);
    if (result.ok) this.confirmed = result.cart;
    else if (this.confirmed?.lines.some((l) => l.key === removal.line.key)) {
      // Not removed after all: the line is shown again, with the reason.
      this.onProblem(result.error);
    }
    if (this.isConnected) this.update();
  }

  /** Saves every edit still waiting (before paying or leaving the screen). */
  private async flushEdits(): Promise<void> {
    await Promise.all([...this.quantities.keys()].map((key) => this.saveQuantity(key)));
    await this.commitRemoval();
  }

  /**
   * A change the server refused. `expired` ends the visit (full screen); anything else is a
   * persistent error state above the list, with retry and the support reference (ADR-0015).
   */
  private onProblem(error: AppError): void {
    const copy = this.context?.strings.cart;
    if (!copy || !this.isConnected) return;
    if (error.kind === 'expired-visit') {
      this.renderExpired();
      return;
    }
    // Paid, not gone: the cart keeps its lines and offers the receipt instead of a retry (#292).
    if (error.kind === 'visit-paid') {
      this.paid = true;
      this.failure = null;
      this.update();
      return;
    }
    this.failure = error;
    this.update();
  }

  private async pay(): Promise<void> {
    const cart = this.displayed();
    if (!cart || !this.service || this.payButton.getAttribute('aria-disabled') === 'true') return;
    this.payButton.setAttribute('aria-busy', 'true');
    await this.flushEdits();
    this.payButton.removeAttribute('aria-busy');
    await this.context?.navigate(PATHS.checkout);
  }

  // ---------------------------------------------------------------- rendering

  private update(): void {
    const copy = this.context?.strings.cart;
    const cart = this.displayed();
    if (!copy || !cart || !this.service) return;
    const pending = this.service.pendingScans();
    const block = payBlock(cart, this.service.online, pending);
    const locked = cart.status === 'locked';
    // A queued scan can still change the amount: editing waits for it (#317), but the visit is
    // not paying, so no locked-payment notice is shown.
    this.dockCount.textContent = copy.items(cart.itemCount);
    this.renderNotices(copy, pending, locked, block);
    this.renderLines(copy, cart.lines, locked || pending > 0);

    const isEmpty = cart.lines.length === 0;
    this.list.hidden = isEmpty;
    this.empty.hidden = !isEmpty || pending > 0;
    this.produce.hidden = isEmpty || cart.lines.some((line) => line.kind === 'weighed');

    this.renderPriceSummary(copy, cart);
    this.total.setAttribute('centavos', String(cart.payableCentavos));
    this.renderPay(copy, cart, block);
  }

  private renderPay(copy: Copy, cart: CartDto, block: PayBlock): void {
    this.dock.hidden = block === 'empty';
    // A paid visit cannot pay again: the dock keeps "Seguir escaneando" and the total, and the
    // receipt link lives in the notice above (#292).
    this.payButton.hidden = this.paid;
    if (this.paid) return;
    // The dock offers the amount that will be charged, not the shelf subtotal (#330).
    const total = formatMoney(cart.payableCentavos);
    const label = this.payButton.querySelector('.cart__pay-label');
    if (label) label.textContent = copy.payAction;
    // The amount lives in the summary next to the button; the name still says what is paid.
    this.payButton.setAttribute('aria-label', copy.pay(total));

    if (block === null) {
      this.payButton.removeAttribute('aria-disabled');
      this.payButton.removeAttribute('aria-describedby');
    } else {
      // aria-disabled, not disabled: the button keeps focus and explains itself from the
      // notices band, where the reason is also visible.
      this.payButton.setAttribute('aria-disabled', 'true');
      this.payButton.setAttribute('aria-describedby', 'cart-pay-note');
    }
  }

  /**
   * The breakdown above the dock. Production sends no discounts: there is nothing to explain, so
   * the screen keeps exactly its previous look (#331 acceptance).
   */
  private renderPriceSummary(copy: Copy, cart: CartDto): void {
    if (cart.discounts.length === 0) {
      this.priceSummary.hidden = true;
      this.priceSummary.replaceChildren();
      return;
    }
    const strings = this.context?.strings;
    if (!strings) return;
    this.priceSummary.hidden = false;
    this.priceSummary.replaceChildren(
      createPriceSummary({
        subtotalCentavos: cart.totalCentavos,
        discounts: cart.discounts,
        totalCentavos: cart.payableCentavos,
        totalLabel: 'toPay',
        copy: strings.pricing,
      }),
    );
  }

  private renderNotices(copy: Copy, pending: number, locked: boolean, block: PayBlock): void {
    if (this.failure !== null) {
      this.notices.replaceChildren(this.failurePanel(copy, this.failure));
      this.notices.hidden = false;
      return;
    }
    if (this.paid) {
      this.payNote = null;
      this.notices.replaceChildren(this.paidNotice(copy));
      this.notices.hidden = false;
      return;
    }

    const notices: HTMLElement[] = [];
    if (this.stale) notices.push(this.notice('offline', copy.savedCopy));
    if (this.reconciling && !this.stale) {
      const updating = this.notice(null, copy.updating);
      updating.classList.add('cart__updating');
      notices.push(updating);
    }
    // The pay note already carries the same sentence when it is the pending scans that block.
    if (pending > 0 && block !== 'pending') notices.push(this.notice('cloud', copy.payPending(pending)));
    if (locked) {
      const link = el('a', 'cart__notice-action', copy.locked.action);
      link.href = PATHS.checkout;
      notices.push(this.notice('clock', copy.locked.title, link));
    }
    this.payNote = block === null || block === 'empty' ? null : this.payNoteFor(copy, block);
    if (this.payNote) notices.push(this.payNote);
    this.notices.replaceChildren(...notices);
    this.notices.hidden = notices.length === 0;
  }

  /**
   * The paid state replaces "Tienes un pago en curso": the purchase is done, so the notice points
   * at the receipt (the proof to leave) and at a new purchase (#292).
   */
  private paidNotice(copy: Copy): HTMLElement {
    // A stacked state, not a one-line notice: on a 360 px screen the two ways out plus the
    // sentence do not fit side by side, and an overflowing row would zoom the page out.
    const notice = el('section', 'at-surface cart__paid');
    const text = el('p', 'cart__paid-text');
    text.append(icon('receipt'), el('span', '', `${copy.paid.title}. ${copy.paid.body}`));
    const actions = el('div', 'cart__paid-actions');
    const receipt = el('a', 'at-button at-button--primary at-button--block', copy.paid.action);
    receipt.href = PATHS.receipt;
    const startOver = el('a', 'at-button at-button--secondary at-button--block', copy.paid.startOver);
    const code = this.service?.entryCode();
    startOver.href = code ? PATHS.storeEntry(code) : PATHS.home;
    actions.append(receipt, startOver);
    notice.append(text, actions);
    return notice;
  }

  /** Why the dock cannot pay yet, in the same voice and shape as the other notices. */
  private payNoteFor(copy: Copy, block: Exclude<PayBlock, null | 'empty'>): HTMLElement {
    const text =
      block === 'offline'
        ? copy.payNeedsConnection
        : block === 'pending'
          ? copy.payPending(this.service?.pendingScans() ?? 0)
          : copy.locked.body;
    const iconName = block === 'offline' ? 'offline' : block === 'pending' ? 'cloud' : 'clock';
    const note = this.notice(iconName, text);
    note.classList.add('cart__pay-note');
    note.id = 'cart-pay-note';
    return note;
  }

  private notice(iconName: string | null, text: string, action?: HTMLElement): HTMLElement {
    const notice = el('p', 'cart__notice');
    if (iconName !== null) notice.append(icon(iconName));
    notice.append(el('span', '', text));
    if (action) notice.append(action);
    return notice;
  }

  /** Keyed update: rows are reused, so a stepper keeps focus while the shopper taps it. */
  private renderLines(copy: Copy, lines: readonly CartLineDto[], editingLocked: boolean): void {
    const keys = new Set(lines.map((line) => line.key));
    for (const [key, parts] of this.rows) {
      if (!keys.has(key)) {
        parts.row.remove();
        this.rows.delete(key);
      }
    }
    lines.forEach((line, index) => {
      const parts = this.rows.get(line.key) ?? this.createRow(copy, line);
      this.rows.set(line.key, parts);
      if (this.list.children[index] !== parts.row)
        this.list.insertBefore(parts.row, this.list.children[index] ?? null);

      parts.price.setAttribute('centavos', String(line.totalCentavos));
      if (line.kind === 'unit') {
        parts.meta.textContent = copy.unitPrice(formatMoney(line.unitPriceCentavos));
        if (parts.stepper && parts.stepper.value !== line.quantity) parts.stepper.value = line.quantity;
      } else {
        parts.meta.textContent = copy.weighed(formatWeight(line.grams), formatMoney(line.pricePerKgCentavos));
      }
      parts.stepper?.toggleAttribute('inert', editingLocked);
      parts.remove.disabled = editingLocked;
    });
  }

  private createRow(copy: Copy, line: CartLineDto): RowParts {
    const row = el('li', 'at-row cart-line');
    row.dataset['key'] = line.key;
    const lead = el('span', `at-row__lead${line.kind === 'weighed' ? ' at-row__lead--weighed' : ''}`);
    lead.append(icon(line.kind === 'weighed' ? 'scales' : 'basket'));

    const body = el('span', 'at-row__body');
    const meta = el('span', 'at-row__meta');
    const controls = el('span', 'cart-line__controls');
    let stepper: AtQuantityStepper | null = null;
    if (line.kind === 'unit') {
      stepper = el('at-quantity-stepper') as AtQuantityStepper;
      stepper.setAttribute('min', '1');
      stepper.setAttribute('max', '99');
      stepper.setAttribute('value', String(line.quantity));
      stepper.setAttribute('label', copy.quantity(line.name));
      stepper.setAttribute('decrement-label', copy.decrease);
      stepper.setAttribute('increment-label', copy.increase);
      stepper.addEventListener('change', (event) => {
        this.onQuantity(line, (event as CustomEvent<{ value: number }>).detail.value);
      });
      controls.append(stepper);
    } else {
      const badge = el('span', 'at-badge at-badge--waiting');
      badge.append(icon('scales'), copy.weighedBadge);
      controls.append(badge);
    }
    body.append(el('span', 'at-row__title', line.name), meta, controls);

    // Price on the title line, "Quitar" under it: the row keeps one measure for the text and
    // one column for what the shopper can do with the line (DESIGN.md, proposal row).
    const trail = el('span', 'at-row__trail cart-line__trail');
    const price = el('at-price');
    const remove = el('button', 'at-icon-button cart-line__remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', copy.remove(line.name));
    remove.append(icon('trash'));
    remove.addEventListener('click', () => this.onRemove(line));
    trail.append(price, remove);
    row.append(lead, body, trail);
    return { row, meta, price, stepper, remove };
  }

  private showCard(message: string, action?: HTMLElement): void {
    this.undoCard.replaceChildren(el('span', 'cart__undo-text', message), ...(action ? [action] : []));
    this.undoCard.hidden = false;
    clearTimeout(this.cardTimer);
    if (!action) this.cardTimer = setTimeout(() => this.hideCard(), UNDO_MS);
  }

  private hideCard(): void {
    clearTimeout(this.cardTimer);
    this.undoCard.hidden = true;
    this.undoCard.replaceChildren();
  }

  /**
   * The change could not be saved: a persistent state with retry (and auto-retry when offline),
   * the shared tone, and the `ALT-XXXXX` reference for staff (ADR-0015).
   */
  private failurePanel(copy: Copy, error: AppError): HTMLElement {
    const offline = error.kind === 'offline';
    const detail = offline ? copy.errors.offline : copy.errors.unavailable;
    return this.panel(
      error,
      detail,
      offline ? 'offline' : 'warning',
      [{ label: detail.action, recovery: { kind: 'retry' }, primary: true }],
      true,
    );
  }

  /** The visit ended while the cart was open: full-screen state with the way back to the entry. */
  private renderExpired(): void {
    const copy = this.context?.strings.cart;
    if (!copy) return;
    const code = this.service?.entryCode();
    const panel = this.panel(
      appError({ kind: 'expired-visit', code: 'session-expired' }),
      copy.errors.expired,
      'clock',
      [
        {
          label: copy.errors.expired.action,
          recovery: { kind: 'navigate', path: code ? PATHS.storeEntry(code) : PATHS.home },
          primary: true,
        },
      ],
      false,
    );
    this.classList.remove('cart--no-session');
    this.replaceChildren(panel);
  }

  /** Builds one error from the shared primitive; retry reads the cart again. */
  private panel(
    error: AppError,
    errorCopy: ErrorCopy,
    iconName: ErrorIcon,
    actions: readonly ErrorAction[],
    support: boolean,
  ): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.cart : location.pathname,
      at: new Date(),
      online: this.service?.online ?? true,
      userAgent: navigator.userAgent,
      copy: errorCopy,
      icon: iconName,
      actions,
    });
    return renderErrorState(
      presentation,
      {
        onRetry: () => {
          this.failure = null;
          this.update();
          void this.refresh();
        },
        onNavigate: (path) => void this.context?.navigate(path),
      },
      {
        headingLevel: error.kind === 'expired-visit' ? 1 : 2,
        retryOnOnline: error.kind === 'offline',
        showSupport: support,
      },
    );
  }

  private renderScreen(copy: Copy, storeName: string): void {
    const band = el('header', 'at-band cart__band');
    const top = el('div', 'at-band__top');
    const back = el('a', 'at-icon-button');
    back.href = PATHS.scanner;
    back.setAttribute('aria-label', copy.keepScanning);
    back.append(icon('arrow-left'));
    const chip = el('span', 'at-chip');
    chip.append(icon('store'), storeName);
    const actions = el('div', 'at-band__actions');
    actions.append(chip);
    if (this.context) actions.append(createMenuTrigger(this.context.strings, this.context.openMenu));
    top.append(back, actions);
    const body = el('div', 'at-band__body');
    const h1 = el('h1', 'at-display', copy.heading);
    h1.tabIndex = -1;
    body.append(h1);
    band.append(top, body);

    const content = el('div', 'cart__content');
    this.notices = el('div', 'cart__notices');
    this.list = el('ul', 'at-list at-surface cart__lines');
    this.list.tabIndex = -1;
    this.list.setAttribute('aria-label', copy.heading);
    this.produce = el('aside', 'cart__produce');
    const produceIcon = el('span', 'cart__produce-icon');
    produceIcon.append(icon('produce'));
    const produceText = el('span', 'cart__produce-text');
    produceText.append(
      el('strong', '', copy.produceReminder.title),
      el('span', '', copy.produceReminder.body),
    );
    this.produce.append(produceIcon, produceText);

    this.empty = el('section', 'at-empty cart__empty');
    const emptyIcon = el('span', 'at-empty__icon');
    emptyIcon.append(icon('scan'));
    const scan = el('a', 'at-button at-button--secondary');
    scan.href = PATHS.scanner;
    scan.append(icon('scan'), el('span', '', copy.empty.action));
    this.empty.append(
      emptyIcon,
      el('h2', '', copy.empty.title),
      el('p', 'at-empty__body', copy.empty.body),
      scan,
    );
    this.priceSummary = el('div', 'at-surface cart__summary');
    this.priceSummary.hidden = true;
    content.append(this.notices, this.list, this.priceSummary, this.produce, this.empty);

    this.undoCard = el('div', 'at-surface cart__undo');
    this.undoCard.hidden = true;

    // The dock: scan again, see the running total, pay. Floating in the thumb zone on a phone and
    // a tablet; from 64rem it is the sticky summary aside beside the list (DESIGN.md "Responsive").
    this.dock = el('nav', 'at-dock cart__dock at-split__aside');
    this.dock.setAttribute('aria-label', copy.heading);
    const scanAgain = el('a', 'at-scan-button cart__scan');
    scanAgain.href = PATHS.scanner;
    scanAgain.setAttribute('aria-label', copy.keepScanning);
    scanAgain.append(icon('scan'));
    const summary = el('span', 'at-dock__summary cart__total');
    this.dockCount = el('span', 'at-dock__count');
    this.total = el('at-price');
    summary.append(this.dockCount, this.total);
    // Ink, not brand: "Pagar" must not compete with the green scan button next to it.
    this.payButton = el('button', 'at-button at-button--ink cart__pay');
    this.payButton.type = 'button';
    const trail = el('span', 'at-button__trail');
    trail.append(icon('arrow-right'));
    this.payButton.append(el('span', 'cart__pay-label', copy.payAction), trail);
    this.payButton.addEventListener('click', () => void this.pay());
    this.dock.append(scanAgain, summary, this.payButton);

    this.announcer = announcer();

    // One wrapper for the two-column layout: on a phone it is a single column with the same
    // content, so the markup change alone never moves the mobile screen.
    const split = el('div', 'cart__split at-split');
    split.append(content, this.dock);
    this.replaceChildren(band, split, this.undoCard, this.announcer);
  }

  private renderNoSession(copy: Copy): void {
    this.classList.add('cart--no-session');
    const panel = this.panel(
      appError({ kind: 'expired-visit', code: 'session-expired' }),
      copy.noSession,
      'qr-code',
      [{ label: copy.noSession.action, recovery: { kind: 'navigate', path: PATHS.home }, primary: true }],
      false,
    );
    this.replaceChildren(panel);
  }
}
