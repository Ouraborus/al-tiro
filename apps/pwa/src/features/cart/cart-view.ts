import type { CartDto, CartLineDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { formatMoney, type AtBottomSheet, type AtQuantityStepper, el, icon } from '../../ui';
import { formatWeight, payBlock, withoutLine, withQuantity, type PayBlock } from './cart-state';
import { CartService, type CartProblem } from './cart.service';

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
  private readonly quantities = new Map<string, { value: number; timer: ReturnType<typeof setTimeout> }>();
  private removal: PendingRemoval | null = null;
  private readonly rows = new Map<string, RowParts>();
  private cleanups: (() => void)[] = [];
  private cardTimer: ReturnType<typeof setTimeout> | undefined;

  private notices!: HTMLElement;
  private list!: HTMLUListElement;
  private produce!: HTMLElement;
  private empty!: HTMLElement;
  private undoCard!: HTMLElement;
  private dock!: HTMLElement;
  private dockCount!: HTMLElement;
  private total!: HTMLElement;
  private payNote: HTMLElement | null = null;
  private payButton!: HTMLButtonElement;
  private announcer!: HTMLElement;
  private expiredSheet!: AtBottomSheet;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('cart');
    this.service = new CartService(context.services);
    const copy = context.strings.cart;
    const session = this.service.session();
    if (!session) {
      this.renderNoSession(copy);
      return;
    }

    this.renderScreen(copy, session.store.name);
    this.confirmed = session.cart;
    this.stale = !this.service.online;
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
    if ('problem' in result) {
      this.expiredSheet.show();
      return;
    }
    this.confirmed = result.cart;
    this.stale = result.stale;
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
      this.onProblem('offline');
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
    if (copy && cart) this.announce(copy.quantityChanged(line.name, value, formatMoney(cart.totalCentavos)));
  }

  private async saveQuantity(lineKey: string): Promise<void> {
    const pending = this.quantities.get(lineKey);
    if (!pending || !this.service) return;
    clearTimeout(pending.timer);
    const result = await this.service.setQuantity(lineKey, pending.value);
    // Only forget the edit if the shopper did not change it again meanwhile.
    if (this.quantities.get(lineKey) === pending) this.quantities.delete(lineKey);
    if (result.ok) this.confirmed = result.cart;
    else this.onProblem(result.problem);
    if (this.isConnected) this.update();
  }

  private onRemove(line: CartLineDto): void {
    const copy = this.context?.strings.cart;
    if (!copy) return;
    if (!this.service?.online) {
      this.onProblem('offline');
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
    this.announce(copy.removed(line.name));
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
    this.announce(copy.restored(removal.line.name));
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
      this.onProblem(result.problem);
    }
    if (this.isConnected) this.update();
  }

  /** Saves every edit still waiting (before paying or leaving the screen). */
  private async flushEdits(): Promise<void> {
    await Promise.all([...this.quantities.keys()].map((key) => this.saveQuantity(key)));
    await this.commitRemoval();
  }

  private onProblem(problem: CartProblem): void {
    const copy = this.context?.strings.cart;
    if (!copy || !this.isConnected) return;
    if (problem === 'expired') {
      this.expiredSheet.show();
      return;
    }
    const message =
      problem === 'offline'
        ? copy.errors.offline
        : problem === 'locked'
          ? copy.locked.body
          : copy.errors.unavailable;
    this.showCard(message);
    this.announce(message);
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

    this.dockCount.textContent = copy.items(cart.itemCount);
    this.renderNotices(copy, pending, locked, block);
    this.renderLines(copy, cart.lines, locked);

    const isEmpty = cart.lines.length === 0;
    this.list.hidden = isEmpty;
    this.empty.hidden = !isEmpty || pending > 0;
    this.produce.hidden = isEmpty || cart.lines.some((line) => line.kind === 'weighed');

    this.total.setAttribute('centavos', String(cart.totalCentavos));
    this.renderPay(copy, cart, block);
  }

  private renderPay(copy: Copy, cart: CartDto, block: PayBlock): void {
    this.dock.hidden = block === 'empty';
    const total = formatMoney(cart.totalCentavos);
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

  private renderNotices(copy: Copy, pending: number, locked: boolean, block: PayBlock): void {
    const notices: HTMLElement[] = [];
    if (this.stale) notices.push(this.notice('offline', copy.savedCopy));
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

  private notice(iconName: string, text: string, action?: HTMLElement): HTMLElement {
    const notice = el('p', 'cart__notice');
    notice.append(icon(iconName), el('span', '', text));
    if (action) notice.append(action);
    return notice;
  }

  /** Keyed update: rows are reused, so a stepper keeps focus while the shopper taps it. */
  private renderLines(copy: Copy, lines: readonly CartLineDto[], locked: boolean): void {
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
      parts.stepper?.toggleAttribute('inert', locked);
      parts.remove.disabled = locked;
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
    const remove = el('button', 'at-icon-button cart-line__remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', copy.remove(line.name));
    remove.append(icon('trash'));
    remove.addEventListener('click', () => this.onRemove(line));
    controls.append(remove);
    body.append(el('span', 'at-row__title', line.name), meta, controls);

    const trail = el('span', 'at-row__trail cart-line__total');
    const price = el('at-price');
    trail.append(price);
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

  private announce(text: string): void {
    this.announcer.textContent = '';
    requestAnimationFrame(() => {
      this.announcer.textContent = text;
    });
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
    content.append(this.notices, this.list, this.produce, this.empty);

    this.undoCard = el('div', 'at-surface cart__undo');
    this.undoCard.hidden = true;

    // The dock: scan again, see the running total, pay. Fixed in the thumb zone (DESIGN.md).
    this.dock = el('nav', 'at-dock cart__dock');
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

    this.announcer = el('p', 'at-visually-hidden');
    this.announcer.setAttribute('role', 'status');

    this.expiredSheet = el('at-bottom-sheet') as AtBottomSheet;
    const dialog = el('dialog');
    const title = el('h2', '', copy.errors.expired.title);
    title.id = 'cart-expired-title';
    dialog.setAttribute('aria-labelledby', title.id);
    const entry = el('a', 'at-button at-button--primary at-button--block', copy.errors.expired.action);
    const code = this.service?.entryCode();
    entry.href = code ? PATHS.storeEntry(code) : PATHS.home;
    dialog.append(title, el('p', 'at-muted cart__sheet-text', copy.errors.expired.body), entry);
    this.expiredSheet.append(dialog);

    this.replaceChildren(band, content, this.undoCard, this.dock, this.announcer, this.expiredSheet);
  }

  private renderNoSession(copy: Copy): void {
    const body = el('section', 'at-empty cart__no-session');
    const badge = el('span', 'at-empty__icon');
    badge.append(icon('qr-code'));
    const h1 = el('h1', '', copy.noSession.title);
    h1.tabIndex = -1;
    const home = el('a', 'at-button at-button--secondary', copy.noSession.action);
    home.href = PATHS.home;
    body.append(badge, h1, el('p', 'at-empty__body', copy.noSession.body), home);
    this.classList.add('cart--no-session');
    this.replaceChildren(body);
  }
}
