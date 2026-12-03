import type { CheckoutDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import type { PaymentOutcome } from '../../services/api/shopper-api';
import { formatMoney, type AtBottomSheet } from '../../ui';
import {
  formatCountdown,
  isValidPhone,
  stateFor,
  type CheckoutState,
  type PayProblem,
} from './checkout-state';
import { CheckoutService } from './checkout.service';

type Copy = ViewContext['strings']['checkout'];

/** Time to enjoy "¡Listo, pagado!" before the receipt opens by itself. */
const PAID_PAUSE_MS = 1_800;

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

/**
 * Screen 4 — payment (`/pagar`). The shopper sends a CoDi request to their own bank app, gets
 * step-by-step guidance while they accept it there, and sees the confirmation arrive live. The
 * receipt only opens once the server says the bank confirmed (webhook) and the receipt exists.
 */
export class CheckoutScreen extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: CheckoutService | null = null;
  private state: CheckoutState = { kind: 'loading' };
  private stopWatching: (() => void) | null = null;
  private countdown: ReturnType<typeof setInterval> | undefined;
  private paidTimer: ReturnType<typeof setTimeout> | undefined;
  private cleanups: (() => void)[] = [];

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('checkout');
    this.service = new CheckoutService(context.services);
    this.render();

    const onVisibility = () => {
      // Back from the bank app: read the state at once instead of waiting for the stream.
      if (document.visibilityState === 'visible' && this.state.kind === 'waiting') void this.catchUp();
    };
    document.addEventListener('visibilitychange', onVisibility);
    this.cleanups.push(
      () => document.removeEventListener('visibilitychange', onVisibility),
      context.services.bus.on('connectivity-changed', ({ online }) => {
        if (online && this.state.kind === 'waiting') void this.catchUp();
        this.renderConnectivity();
      }),
    );
    void this.service.load().then((state) => this.setState(state));
  }

  disconnectedCallback(): void {
    this.stopWatching?.();
    this.stopWatching = null;
    clearInterval(this.countdown);
    clearTimeout(this.paidTimer);
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }

  // ---------------------------------------------------------------- state

  private setState(next: CheckoutState): void {
    const previous = this.state;
    this.state = next;
    if (!this.isConnected) return;

    if (next.kind === 'waiting' && !this.stopWatching) {
      this.stopWatching = this.service?.watch((checkout) => this.onCheckout(checkout)) ?? null;
    }
    if (next.kind !== 'waiting') {
      this.stopWatching?.();
      this.stopWatching = null;
    }

    // Same screen with fresher data (e.g. a stream update while waiting): keep the DOM.
    if (previous.kind === next.kind && next.kind === 'waiting') return;
    this.render();
    if (previous.kind !== 'loading' || next.kind !== 'review') {
      this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    }
    if (next.kind === 'paid') {
      this.paidTimer = setTimeout(() => void this.openReceipt(), PAID_PAUSE_MS);
    }
  }

  private onCheckout(checkout: CheckoutDto): void {
    const next = stateFor(checkout);
    // A new payment request replaces an old, settled one only through `pay()`.
    if (this.state.kind === 'waiting' || next.kind === 'paid') this.setState(next);
  }

  private async catchUp(): Promise<void> {
    const checkout = await this.service?.current();
    if (checkout && this.isConnected) this.onCheckout(checkout);
  }

  private async openReceipt(): Promise<void> {
    clearTimeout(this.paidTimer);
    // Replace: going back from the receipt must not land on a finished payment.
    await this.context?.navigate(PATHS.receipt, { replace: true });
  }

  // ---------------------------------------------------------------- rendering

  private render(): void {
    const copy = this.context?.strings.checkout;
    if (!copy) return;
    clearInterval(this.countdown);
    const state = this.state;
    this.toggleAttribute('aria-busy', state.kind === 'loading');
    this.dataset['state'] = state.kind;

    switch (state.kind) {
      case 'loading':
        this.replaceChildren(this.band(copy.heading, null), this.loadingBody());
        return;
      case 'review':
        this.renderReview(copy, state.cart.totalCentavos, state.cart.itemCount);
        return;
      case 'waiting':
        this.renderWaiting(copy, state.checkout);
        return;
      case 'paid':
        this.renderPaid(copy);
        return;
      case 'expired':
      case 'failed':
        this.renderSettledWithoutPayment(copy, state.kind);
        return;
      case 'empty':
        this.renderMessage('basket', copy.empty.title, copy.empty.body, copy.empty.action, PATHS.scanner);
        return;
      case 'expired-visit': {
        const code = this.service?.entryCode();
        this.renderMessage(
          'clock',
          copy.expiredVisit.title,
          copy.expiredVisit.body,
          copy.expiredVisit.action,
          code ? PATHS.storeEntry(code) : PATHS.home,
        );
        return;
      }
    }
  }

  /** The store band. `heading` null: the screen's h1 lives in its body (results). */
  private band(heading: string | null, lede: string | null, badge?: HTMLElement): HTMLElement {
    const band = el('header', 'at-band checkout__band');
    const top = el('div', 'at-band__top');
    const chip = el('span', 'at-chip');
    chip.append(icon('store'), this.service?.session()?.store.name ?? '');
    top.append(chip);
    if (this.context) top.append(createMenuTrigger(this.context.strings, this.context.openMenu));
    band.append(top);
    if (heading === null) return band;
    const body = el('div', 'at-band__body');
    if (badge) body.append(badge);
    const h1 = el('h1', 'at-display', heading);
    h1.tabIndex = -1;
    body.append(h1);
    if (lede) body.append(el('p', 'at-band__lede', lede));
    band.append(body);
    return band;
  }

  private loadingBody(): HTMLElement {
    const content = el('div', 'checkout__content');
    const ticket = el('div', 'at-surface checkout__skeleton');
    ticket.setAttribute('aria-hidden', 'true');
    ticket.append(
      el('span', 'at-skeleton checkout__skeleton-line'),
      el('span', 'at-skeleton checkout__skeleton-price'),
    );
    content.append(ticket);
    return content;
  }

  /** The ticket with the amount: same object in review and while waiting. */
  private ticketTop(copy: Copy, totalCentavos: number, caption: string, badge?: HTMLElement): HTMLElement {
    const part = el('div', 'at-ticket__part');
    const eyebrow = el('span', 'at-eyebrow');
    eyebrow.append(icon('bank'), copy.totalLabel);
    const price = el('at-price');
    price.setAttribute('size', 'lg');
    price.setAttribute('centavos', String(totalCentavos));
    part.append(eyebrow, price, el('span', 'at-caption', caption));
    if (badge) part.append(badge);
    return part;
  }

  private renderReview(copy: Copy, totalCentavos: number, items: number): void {
    const content = el('div', 'checkout__content');
    const ticket = el('article', 'at-ticket');
    ticket.setAttribute('aria-label', copy.totalLabel);

    // The phone number the CoDi request goes to.
    const form = el('form', 'at-ticket__part checkout__form');
    form.noValidate = true;
    const field = el('div', 'checkout__field');
    const label = el('label', 'checkout__label', copy.phone.label);
    label.htmlFor = 'checkout-phone';
    const input = el('input', 'checkout__input');
    Object.assign(input, {
      id: 'checkout-phone',
      name: 'phone',
      type: 'tel',
      inputMode: 'numeric',
      autocomplete: 'tel-national',
      enterKeyHint: 'go',
      maxLength: 10,
      required: true,
      value: this.service?.rememberedPhone() ?? '',
    });
    const help = el('p', 'checkout__help', copy.phone.help);
    help.id = 'checkout-phone-help';
    const error = el('p', 'checkout__error');
    error.id = 'checkout-phone-error';
    error.setAttribute('aria-live', 'polite');
    input.setAttribute('aria-describedby', `${help.id} ${error.id}`);
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(0, 10);
      input.removeAttribute('aria-invalid');
      error.textContent = '';
    });
    const remember = el('label', 'checkout__remember');
    const checkbox = el('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'remember';
    checkbox.checked = true;
    remember.append(checkbox, el('span', '', copy.phone.remember));
    field.append(label, input, help, error, remember);
    form.append(field);
    ticket.append(this.ticketTop(copy, totalCentavos, copy.items(items)), form);
    content.append(ticket);

    const actions = el('div', 'checkout__actions');
    const note = el('p', 'checkout__note');
    note.id = 'checkout-note';
    const pay = el('button', 'at-button at-button--primary at-button--block checkout__pay');
    pay.type = 'submit';
    pay.setAttribute('form', 'checkout-form');
    form.id = 'checkout-form';
    const payLabel = el('span', '', copy.pay(formatMoney(totalCentavos)));
    const trail = el('span', 'at-button__trail');
    trail.append(icon('arrow-right'));
    pay.append(payLabel, trail);
    const back = el('a', 'at-button at-button--ghost at-button--block', copy.backToCart);
    back.href = PATHS.cart;
    actions.append(note, pay, back);

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submit(copy, input, error, checkbox, pay, payLabel, totalCentavos);
    });

    this.replaceChildren(this.band(copy.heading, copy.lede), content, actions, this.announcer());
    this.renderConnectivity();
  }

  private async submit(
    copy: Copy,
    input: HTMLInputElement,
    error: HTMLElement,
    remember: HTMLInputElement,
    pay: HTMLButtonElement,
    label: HTMLElement,
    totalCentavos: number,
  ): Promise<void> {
    if (
      !this.service ||
      pay.getAttribute('aria-busy') === 'true' ||
      pay.getAttribute('aria-disabled') === 'true'
    )
      return;
    if (!isValidPhone(input.value)) {
      input.setAttribute('aria-invalid', 'true');
      error.textContent = copy.phone.invalid;
      input.focus();
      return;
    }
    pay.setAttribute('aria-busy', 'true');
    label.textContent = copy.sending;
    const result = await this.service.pay(input.value, remember.checked);
    pay.removeAttribute('aria-busy');
    label.textContent = copy.pay(formatMoney(totalCentavos));
    if (result.ok) {
      this.setState(result.state);
      return;
    }
    if (result.problem === 'expired-visit') return this.setState({ kind: 'expired-visit' });
    if (result.problem === 'empty') return this.setState({ kind: 'empty' });
    const message = this.problemMessage(copy, result.problem);
    error.textContent = message;
    if (result.problem === 'invalid-phone' || result.problem === 'rejected')
      input.setAttribute('aria-invalid', 'true');
  }

  private problemMessage(copy: Copy, problem: PayProblem): string {
    switch (problem) {
      case 'invalid-phone':
        return copy.phone.invalid;
      case 'offline':
        return copy.errors.offline;
      case 'provider':
        return copy.errors.provider;
      case 'store-not-connected':
        return copy.errors.storeNotConnected;
      case 'rejected':
        return copy.errors.rejected;
      default:
        return copy.errors.unavailable;
    }
  }

  private renderWaiting(copy: Copy, checkout: CheckoutDto): void {
    const store = this.service?.session()?.store.name ?? '';
    const total = formatMoney(checkout.totalCentavos);
    const badge = el('span', 'at-badge at-badge--waiting at-badge--live', copy.waiting.badge);

    const content = el('div', 'checkout__content');
    const ticket = el('article', 'at-ticket');
    ticket.setAttribute('aria-label', copy.totalLabel);
    const bottom = el('div', 'at-ticket__part');
    const steps = el('ol', 'checkout__steps');
    copy.waiting.steps(store, total).forEach((step, index) => {
      const item = el('li', 'checkout__step');
      const number = el('span', 'checkout__step-number', String(index + 1));
      number.setAttribute('aria-hidden', 'true');
      const text = el('span', 'checkout__step-text');
      text.append(el('strong', '', step.title), el('span', '', step.body));
      item.append(number, text);
      steps.append(item);
    });
    const timer = el('p', 'checkout__timer');
    timer.setAttribute('role', 'timer');
    bottom.append(steps, timer);

    const expiresAt = checkout.paymentRequest ? Date.parse(checkout.paymentRequest.expiresAt) : NaN;
    const tick = () => {
      timer.textContent = Number.isNaN(expiresAt)
        ? ''
        : copy.waiting.expiresIn(formatCountdown(expiresAt - Date.now()));
    };
    tick();
    this.countdown = setInterval(tick, 1_000);

    ticket.append(this.ticketTop(copy, checkout.totalCentavos, store, badge), bottom);
    content.append(ticket);

    const offline = el('p', 'checkout__offline');
    offline.dataset['connectivityNote'] = '';
    offline.append(icon('offline'), el('span', '', copy.waiting.offline));
    content.append(offline);

    const demo = el('section', 'checkout__demo');
    demo.hidden = true;
    if (this.service?.demoAvailable() === true) {
      demo.hidden = false;
      const title = el('h2', 'checkout__demo-title', copy.demo.title);
      const buttons = el('div', 'checkout__demo-buttons');
      const answer = (label: string, outcome: PaymentOutcome, variant: string) => {
        const button = el('button', `at-button ${variant}`, label);
        button.type = 'button';
        button.addEventListener('click', async () => {
          button.setAttribute('aria-busy', 'true');
          await this.service?.demoSettle(outcome);
          button.removeAttribute('aria-busy');
          void this.catchUp();
        });
        return button;
      };
      buttons.append(
        answer(copy.demo.approve, 'paid', 'at-button--secondary'),
        answer(copy.demo.reject, 'failed', 'at-button--ghost'),
        answer(copy.demo.expire, 'expired', 'at-button--ghost'),
      );
      demo.append(title, el('p', 'checkout__demo-body', copy.demo.body), buttons);
    }
    content.append(demo);

    const actions = el('div', 'checkout__actions');
    if (checkout.paymentRequest?.link) {
      const open = el('a', 'at-button at-button--primary at-button--block', copy.waiting.openBank);
      open.href = checkout.paymentRequest.link;
      open.dataset['router'] = 'off';
      actions.append(open);
    }
    const helpButton = el('button', 'at-button at-button--ghost at-button--block', copy.waiting.help.open);
    helpButton.type = 'button';
    const sheet = this.helpSheet(copy);
    helpButton.addEventListener('click', () => sheet.show());
    actions.append(helpButton);

    this.replaceChildren(this.band(copy.waiting.heading, null), content, actions, sheet, this.announcer());
    this.renderConnectivity();
  }

  private helpSheet(copy: Copy): AtBottomSheet {
    const sheet = el('at-bottom-sheet') as AtBottomSheet;
    const dialog = el('dialog');
    const title = el('h2', '', copy.waiting.help.title);
    title.id = 'checkout-help-title';
    dialog.setAttribute('aria-labelledby', title.id);
    const list = el('ul', 'checkout__tips');
    for (const tip of copy.waiting.help.items) list.append(el('li', '', tip));
    const form = el('form');
    form.method = 'dialog';
    form.append(el('button', 'at-button at-button--primary at-button--block', copy.waiting.help.close));
    dialog.append(title, list, form);
    sheet.append(dialog);
    return sheet;
  }

  private renderPaid(copy: Copy): void {
    const body = el('section', 'checkout__result checkout__result--paid');
    const mark = el('span', 'checkout__check');
    mark.append(icon('check'));
    const h1 = el('h1', '', copy.paid.heading);
    h1.tabIndex = -1;
    const open = el('button', 'at-button at-button--primary at-button--block', copy.paid.action);
    open.type = 'button';
    open.addEventListener('click', () => void this.openReceipt());
    body.append(mark, h1, el('p', 'checkout__result-body', copy.paid.body), open);
    this.replaceChildren(body, this.announcer());
  }

  private renderSettledWithoutPayment(copy: Copy, kind: 'expired' | 'failed'): void {
    const text = kind === 'expired' ? copy.expired : copy.failed;
    const body = el('section', 'at-empty checkout__result');
    const badge = el('span', 'at-empty__icon');
    badge.append(icon(kind === 'expired' ? 'clock' : 'warning'));
    const h1 = el('h1', '', text.heading);
    h1.tabIndex = -1;
    const retry = el('button', 'at-button at-button--primary at-button--block', text.retry);
    retry.type = 'button';
    retry.addEventListener('click', () => {
      retry.setAttribute('aria-busy', 'true');
      void this.service?.load().then((state) => this.setState(state));
    });
    const back = el('a', 'at-button at-button--ghost at-button--block', copy.backToCart);
    back.href = PATHS.cart;
    const actions = el('div', 'checkout__result-actions');
    actions.append(retry, back);
    body.append(badge, h1, el('p', 'at-empty__body', text.body), actions);
    this.replaceChildren(this.band(null, null), body, this.announcer());
  }

  private renderMessage(iconName: string, title: string, text: string, action: string, href: string): void {
    const body = el('section', 'at-empty checkout__result');
    const badge = el('span', 'at-empty__icon');
    badge.append(icon(iconName));
    const h1 = el('h1', '', title);
    h1.tabIndex = -1;
    const link = el('a', 'at-button at-button--secondary', action);
    link.href = href;
    body.append(badge, h1, el('p', 'at-empty__body', text), link);
    this.replaceChildren(body);
  }

  /** Disables paying without a connection, and shows the offline note while waiting. */
  private renderConnectivity(): void {
    const copy = this.context?.strings.checkout;
    const online = this.service?.online ?? true;
    const note = this.querySelector<HTMLElement>('.checkout__note');
    const pay = this.querySelector<HTMLButtonElement>('.checkout__pay');
    if (copy && note && pay) {
      note.textContent = online ? '' : copy.needsConnection;
      note.hidden = online;
      if (online) {
        pay.removeAttribute('aria-disabled');
        pay.removeAttribute('aria-describedby');
      } else {
        pay.setAttribute('aria-disabled', 'true');
        pay.setAttribute('aria-describedby', note.id);
      }
    }
    const offlineNote = this.querySelector<HTMLElement>('[data-connectivity-note]');
    if (offlineNote) offlineNote.hidden = online;
  }

  private announcer(): HTMLElement {
    const region = el('p', 'at-visually-hidden');
    region.setAttribute('role', 'status');
    return region;
  }
}
