import type { CartDto, CheckoutDto } from '@al-tiro/contracts';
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
import type { PaymentOutcome } from '../../services/api/shopper-api';
import { createField, createPriceSummary, formatMoney, type AtBottomSheet, el, icon } from '../../ui';
import {
  formatCountdown,
  isValidPhone,
  normalizePhone,
  stateFor,
  type CheckoutState,
} from './checkout-state';
import { CheckoutService } from './checkout.service';

type Copy = ViewContext['strings']['checkout'];

/** The amounts of one ticket top: the real prices, the discounts and the charge (#330). */
interface TicketPrice {
  readonly subtotalCentavos: number;
  readonly discounts: CheckoutDto['discounts'];
  readonly totalCentavos: number;
}

/** Time to enjoy "¡Listo, pagado!" before the receipt opens by itself. */
const PAID_PAUSE_MS = 1_800;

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
  /** A charge that could not be sent: shown as a section-level error, never under the phone. */
  private payError: AppError | null = null;
  private paying = false;
  /** The number as typed, kept when the screen rebuilds after a failure. */
  private draftPhone = '';
  private draftRemember = true;
  /** The shopper's explicit choice on a live store (#397): default is real CoDi. */
  private simulatedChoice = false;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('checkout', 'at-screen');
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
        // Back online while reviewing: the queued scans can flush and the amount may change.
        if (online && (this.state.kind === 'review' || this.state.kind === 'pending-review')) {
          void this.reload();
        }
        this.renderConnectivity();
      }),
      context.services.bus.on('cart-changed', () => {
        // A flushed scan or another screen's change moves the total on offer (#305).
        if (this.state.kind === 'review' || this.state.kind === 'pending-review') void this.reload();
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
    // Every render replaces the heading the router focused when it mounted the loading paint, so
    // focus follows the new heading once (including `loading → review`, #255). Without it focus
    // falls back to `document.body` and keyboard/screen-reader users lose their place.
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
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
        this.renderReview(copy, state.cart);
        return;
      case 'pending-review':
        this.renderPendingReview(copy, state.cart, state.pending);
        return;
      case 'waiting':
        this.renderWaiting(copy, state.checkout);
        return;
      case 'paid':
        this.renderPaid(copy, state.checkout);
        return;
      case 'expired':
      case 'failed':
        this.renderSettledWithoutPayment(copy, state.kind);
        return;
      case 'empty':
        this.renderScreenError(
          appError({ kind: 'conflict', code: 'empty-cart' }),
          copy.empty,
          'basket',
          PATHS.scanner,
        );
        return;
      case 'expired-visit': {
        const code = this.service?.entryCode();
        this.renderScreenError(
          appError({ kind: 'expired-visit', code: 'session-expired' }),
          copy.expiredVisit,
          'clock',
          code ? PATHS.storeEntry(code) : PATHS.home,
        );
        return;
      }
    }
  }

  /**
   * The store band, kept local: unlike every other screen it has no wordmark, and the store chip
   * sits in the top row beside the menu rather than above the title, so `createBand` does not fit.
   * `heading` null: the screen's h1 lives in its body (results).
   */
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

  /**
   * The ticket with the amount: same object in review and while waiting. A deployment that
   * applies a discount shows the three-row breakdown instead of the single eyebrow + total
   * (#330); production sends no discounts and keeps exactly the previous ticket.
   */
  private ticketTop(copy: Copy, price: TicketPrice, caption: string, badge?: HTMLElement): HTMLElement {
    const part = el('div', 'at-ticket__part');
    const pricing = this.context?.strings.pricing;
    if (price.discounts.length > 0 && pricing) {
      part.append(
        createPriceSummary({
          subtotalCentavos: price.subtotalCentavos,
          discounts: price.discounts,
          totalCentavos: price.totalCentavos,
          totalLabel: 'toPay',
          copy: pricing,
        }),
      );
    } else {
      const eyebrow = el('span', 'at-eyebrow');
      eyebrow.append(icon('bank'), copy.totalLabel);
      const amount = el('at-price');
      amount.setAttribute('size', 'lg');
      amount.setAttribute('centavos', String(price.totalCentavos));
      part.append(eyebrow, amount);
    }
    part.append(el('span', 'at-caption', caption));
    if (badge) part.append(badge);
    return part;
  }

  private renderReview(copy: Copy, cart: CartDto): void {
    const items = cart.itemCount;
    // What the payment request will charge: the discounted amount, not the shelf subtotal (#330).
    const payableCentavos = cart.payableCentavos;
    const content = el('div', 'checkout__content');
    const ticket = el('article', 'at-ticket');
    ticket.setAttribute('aria-label', copy.totalLabel);

    // The phone number the CoDi request goes to. Its inline error is only about the number.
    const form = el('form', 'at-ticket__part checkout__form');
    form.id = 'checkout-form';
    form.noValidate = true;
    const { field, input, error } = createField({
      id: 'checkout-phone',
      name: 'phone',
      type: 'tel',
      label: copy.phone.label,
      hint: copy.phone.help,
      error: true,
      required: true,
      value: this.draftPhone || this.service?.rememberedPhone() || '',
      inputMode: 'numeric',
      autocomplete: 'tel-national',
      enterKeyHint: 'go',
      // Bounded, not truncated: cleaning happens in `normalizePhone` (#302).
      maxLength: 20,
      className: 'checkout__field',
    });
    error.setAttribute('aria-live', 'polite');
    input.addEventListener('input', () => {
      const normalized = normalizePhone(input.value);
      // Only rewrite text that fits a national number. An unrecognised longer string stays as
      // pasted, so the inline error can explain it instead of silently becoming a wrong number.
      if (normalized.length <= 10) input.value = normalized;
      this.draftPhone = input.value;
      input.removeAttribute('aria-invalid');
      error.textContent = '';
    });
    const remember = el('label', 'checkout__remember');
    const checkbox = el('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'remember';
    checkbox.checked = this.draftRemember;
    remember.append(checkbox, el('span', '', copy.phone.remember));
    field.append(remember);
    form.append(field);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submit(copy, input, error, checkbox, payableCentavos, field);
    });
    const modeChoice = this.service?.simulatedAvailable()
      ? [this.modeChoice(copy, field, payableCentavos)]
      : [];
    ticket.append(
      this.ticketTop(
        copy,
        {
          subtotalCentavos: cart.totalCentavos,
          discounts: cart.discounts,
          totalCentavos: payableCentavos,
        },
        copy.items(items),
      ),
      ...modeChoice,
      form,
    );
    content.append(ticket);

    // A charge that failed gets a section of its own: the phone field keeps only its own errors,
    // so a provider outage is never shown as if the number were wrong.
    if (this.payError !== null) {
      content.append(this.failurePanel(this.payError));
      this.replaceChildren(this.band(copy.heading, copy.lede), content);
      this.renderConnectivity();
      // The failure is what matters now: scroll it fully into view instead of leaving it below
      // the ticket, and let assistive technology land on it (the state is also an alert).
      const panel = this.querySelector<HTMLElement>('.checkout__failure');
      panel?.scrollIntoView?.({ block: 'end' });
      panel?.querySelector<HTMLElement>('.at-error__heading')?.focus({ preventScroll: true });
      return;
    }

    const actions = el('div', 'checkout__actions');
    const note = el('p', 'checkout__note');
    note.id = 'checkout-note';
    const pay = el('button', 'at-button at-button--primary at-button--block checkout__pay');
    pay.type = 'submit';
    pay.setAttribute('form', 'checkout-form');
    const payLabel = el(
      'span',
      '',
      this.simulatedChoice
        ? copy.simulated.pay(formatMoney(payableCentavos))
        : copy.pay(formatMoney(payableCentavos)),
    );
    const trail = el('span', 'at-button__trail');
    trail.append(icon('arrow-right'));
    pay.append(payLabel, trail);
    const back = el('a', 'at-button at-button--ghost at-button--block', copy.backToCart);
    back.href = PATHS.cart;
    actions.append(note, pay, back);

    this.replaceChildren(this.band(copy.heading, copy.lede), content, actions);
    this.renderConnectivity();
  }

  /**
   * The two payment modes of a live store (#397): real CoDi (the default) or a simulated payment
   * that moves no money. The choice is announced, each option is a 44px+ target, and the pay
   * button says which mode will run. A store whose payments are simulated never sees this.
   */
  private modeChoice(copy: Copy, phoneField: HTMLElement, totalCentavos: number): HTMLElement {
    const fieldset = el('fieldset', 'checkout__modes');
    fieldset.append(el('legend', 'checkout__modes-legend', copy.simulated.legend));
    const option = (simulated: boolean, label: string, help: string) => {
      const wrapper = el('label', 'checkout__mode');
      const radio = el('input', 'checkout__mode-input');
      radio.type = 'radio';
      radio.name = 'checkout-mode';
      radio.value = simulated ? 'simulated' : 'codi';
      radio.checked = this.simulatedChoice === simulated;
      radio.addEventListener('change', () => {
        if (!radio.checked) return;
        this.simulatedChoice = simulated;
        phoneField.hidden = simulated;
        this.payError = null;
        // Re-renders the ticket so the pay button and the explanation match the selection; the
        // typed phone survives in `draftPhone`.
        this.render();
      });
      const text = el('span', 'checkout__mode-text');
      text.append(el('strong', 'checkout__mode-label', label), el('span', 'checkout__mode-help', help));
      wrapper.append(radio, text);
      return wrapper;
    };
    fieldset.append(
      option(false, copy.simulated.codi, copy.simulated.codiHelp),
      option(true, copy.simulated.option, copy.simulated.optionHelp),
    );
    if (this.simulatedChoice) {
      const status = el('p', 'checkout__mode-status', copy.simulated.noCharge);
      status.setAttribute('role', 'status');
      fieldset.append(status);
    }
    fieldset.dataset['total'] = String(totalCentavos);
    return fieldset;
  }

  /**
   * The ticket without a way to charge while scans are queued (#305): the total is stale until
   * the phone can reach the API, so the screen explains the wait and points to the cart.
   */
  private renderPendingReview(copy: Copy, cart: CartDto, pending: number): void {
    const strings = this.context?.strings;
    if (!strings) return;
    const content = el('div', 'checkout__content');
    const ticket = el('article', 'at-ticket');
    ticket.setAttribute('aria-label', copy.totalLabel);
    ticket.append(
      this.ticketTop(
        copy,
        {
          subtotalCentavos: cart.totalCentavos,
          discounts: cart.discounts,
          totalCentavos: cart.payableCentavos,
        },
        copy.items(cart.itemCount),
      ),
    );
    content.append(ticket);

    const actions = el('div', 'checkout__actions');
    // The cart screen already owns this sentence: waiting for the signal is the same wait.
    const note = el('p', 'checkout__note', strings.cart.payPending(pending));
    note.setAttribute('role', 'status');
    const back = el('a', 'at-button at-button--ghost at-button--block', copy.backToCart);
    back.href = PATHS.cart;
    actions.append(note, back);
    this.replaceChildren(this.band(copy.heading, copy.lede), content, actions);
    this.renderConnectivity();
  }

  private async submit(
    copy: Copy,
    input: HTMLInputElement,
    error: HTMLElement,
    remember: HTMLInputElement,
    totalCentavos: number,
    phoneField: HTMLElement,
  ): Promise<void> {
    if (this.paying) return;
    // A simulated checkout needs no phone: the fake bank answers it, no bank app is involved.
    const simulated = this.simulatedChoice;
    phoneField.hidden = simulated;
    const phone = normalizePhone(input.value);
    if (!simulated && !isValidPhone(phone)) {
      input.setAttribute('aria-invalid', 'true');
      error.textContent = copy.phone.invalid;
      input.focus();
      return;
    }
    if (!simulated) {
      input.value = phone;
      input.removeAttribute('aria-invalid');
      error.textContent = '';
      this.draftPhone = phone;
    }
    this.draftRemember = remember.checked;
    const pay = this.querySelector<HTMLButtonElement>('.checkout__pay');
    const payLabel = pay?.querySelector<HTMLElement>('span');
    pay?.setAttribute('aria-busy', 'true');
    if (payLabel) payLabel.textContent = copy.sending;
    await this.attemptPay(phone, remember.checked, simulated);
    // A failed charge replaced the actions with the error state; touching the detached nodes is
    // harmless.
    pay?.removeAttribute('aria-busy');
    if (payLabel) {
      payLabel.textContent = simulated
        ? copy.simulated.pay(formatMoney(totalCentavos))
        : copy.pay(formatMoney(totalCentavos));
    }
  }

  /** Sends the CoDi request and turns a refusal into the shared error state. */
  private async attemptPay(phone: string, remember: boolean, simulated = false): Promise<void> {
    if (!this.service || this.paying) return;
    this.paying = true;
    try {
      const result = await this.service.pay(phone, remember, simulated);
      if (!this.isConnected) return;
      if (result.ok) {
        this.payError = null;
        this.setState(result.state);
        return;
      }
      switch (result.failure.kind) {
        case 'invalid-phone': {
          const input = this.querySelector<HTMLInputElement>('#checkout-phone');
          const fieldError = this.querySelector<HTMLElement>('#checkout-phone-error');
          if (input && fieldError) {
            input.setAttribute('aria-invalid', 'true');
            fieldError.textContent = this.context?.strings.checkout.phone.invalid ?? '';
            input.focus();
          }
          return;
        }
        case 'expired-visit':
          this.setState({ kind: 'expired-visit' });
          return;
        case 'empty':
          this.setState({ kind: 'empty' });
          return;
        case 'pending-scans':
          // The queued scans did not reach the server: no charge was created, show the wait.
          await this.reload();
          return;
        case 'api':
          this.payError = apiError(result.failure.code, result.failure.status, result.failure);
          this.render();
          return;
      }
    } finally {
      this.paying = false;
    }
  }

  /** "Intentar de nuevo" on a failed charge: sends again with the number as it is now. */
  private async retryPayment(): Promise<void> {
    const input = this.querySelector<HTMLInputElement>('#checkout-phone');
    const remember = this.querySelector<HTMLInputElement>('input[name="remember"]');
    const fieldError = this.querySelector<HTMLElement>('#checkout-phone-error');
    const phone = normalizePhone(input?.value ?? this.draftPhone);
    if (!isValidPhone(phone)) {
      input?.setAttribute('aria-invalid', 'true');
      if (fieldError) fieldError.textContent = this.context?.strings.checkout.phone.invalid ?? '';
      input?.focus();
      return;
    }
    if (input) input.value = phone;
    input?.removeAttribute('aria-invalid');
    if (fieldError) fieldError.textContent = '';
    this.draftPhone = phone;
    this.draftRemember = remember?.checked ?? true;
    await this.attemptPay(phone, this.draftRemember, this.simulatedChoice);
  }

  /**
   * The section-level error for a charge that was not sent. Wording and the way out are this
   * screen's; tone, reference, support block and rendering come from `app/errors` (ADR-0015).
   */
  private failurePanel(error: AppError): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const copy = strings.checkout;
    const retry = (label: string): ErrorAction => ({
      label,
      recovery: { kind: 'retry' },
      primary: true,
    });
    const back: ErrorAction = {
      label: copy.backToCart,
      recovery: { kind: 'navigate', path: PATHS.cart },
      primary: false,
    };
    const byCode: Partial<Record<string, { copy: ErrorCopy; icon: ErrorIcon; actions: ErrorAction[] }>> = {
      'network-unavailable': {
        copy: copy.errors.offline,
        icon: 'offline',
        actions: [retry(copy.errors.offline.action), back],
      },
      'payment-provider-unavailable': {
        copy: copy.errors.provider,
        icon: 'warning',
        actions: [retry(copy.errors.provider.action), back],
      },
      'store-not-connected': {
        copy: copy.errors.storeNotConnected,
        icon: 'store',
        // Only the merchant can connect payments, so retrying cannot help: just the way back.
        actions: [{ ...back, label: copy.errors.storeNotConnected.action, primary: true }],
      },
      'payment-rejected': {
        copy: copy.errors.rejected,
        icon: 'warning',
        actions: [retry(copy.errors.rejected.action), back],
      },
      'validation-failed': {
        copy: copy.errors.rejected,
        icon: 'warning',
        actions: [retry(copy.errors.rejected.action), back],
      },
    };
    const view = byCode[error.code] ?? {
      copy: copy.errors.unavailable,
      icon: 'warning' as ErrorIcon,
      actions: [retry(copy.errors.unavailable.action), back],
    };
    const presentation = presentError(error, {
      strings,
      route: this.route(),
      at: new Date(),
      online: this.service?.online ?? true,
      userAgent: navigator.userAgent,
      copy: view.copy,
      icon: view.icon,
      actions: view.actions,
    });
    const panel = renderErrorState(
      presentation,
      {
        onRetry: () => void this.retryPayment(),
        onNavigate: (path) => void this.context?.navigate(path),
      },
      { headingLevel: 2, retryOnOnline: error.kind === 'offline' },
    );
    panel.classList.add('checkout__failure');
    return panel;
  }

  /** The current path, without query values, for the support reference. */
  private route(): string {
    return typeof location === 'undefined' ? PATHS.checkout : location.pathname;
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

    ticket.append(
      this.ticketTop(
        copy,
        {
          subtotalCentavos: checkout.subtotalCentavos,
          discounts: checkout.discounts,
          totalCentavos: checkout.totalCentavos,
        },
        store,
        badge,
      ),
      bottom,
    );
    content.append(ticket);

    // The simulated mark shows early, while the shopper waits for the demo bank (#397).
    if (checkout.simulated) {
      const mark = el('p', 'checkout__simulated-mark', copy.simulated.waitingMark);
      mark.setAttribute('role', 'status');
      content.append(mark);
    }

    const offline = el('p', 'checkout__offline');
    offline.dataset['connectivityNote'] = '';
    offline.append(icon('offline'), el('span', '', copy.waiting.offline));
    content.append(offline);

    const demo = el('section', 'checkout__demo');
    demo.hidden = true;
    if (checkout.simulated) {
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

    this.replaceChildren(this.band(copy.waiting.heading, null), content, actions, sheet);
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

  /**
   * The paid moment is its own mark (a 6rem brand disc that springs in), not the standard empty
   * state, so it keeps local markup while the two quieter result states use `createEmptyState`.
   */
  private renderPaid(copy: Copy, checkout: CheckoutDto): void {
    const body = el('section', 'checkout__result checkout__result--paid');
    const mark = el('span', 'checkout__check');
    mark.append(icon('check'));
    const h1 = el('h1', '', copy.paid.heading);
    h1.tabIndex = -1;
    const open = el('button', 'at-button at-button--primary at-button--block', copy.paid.action);
    open.type = 'button';
    open.addEventListener('click', () => void this.openReceipt());
    body.append(mark, h1);
    // A simulated purchase is marked at the paid moment too (#397): nothing was charged.
    if (checkout.simulated) {
      const simulatedMark = el('p', 'checkout__simulated-mark', copy.simulated.waitingMark);
      simulatedMark.setAttribute('role', 'status');
      body.append(simulatedMark);
    }
    body.append(
      el('p', 'checkout__result-body', checkout.simulated ? copy.simulated.paidBody : copy.paid.body),
      open,
    );
    this.replaceChildren(body);
  }

  private renderSettledWithoutPayment(copy: Copy, kind: 'expired' | 'failed'): void {
    const text = kind === 'expired' ? copy.expired : copy.failed;
    const error = appError({
      kind: kind === 'expired' ? 'conflict' : 'unavailable',
      code: kind === 'expired' ? 'payment-expired' : 'payment-failed',
      retryable: true,
    });
    const panel = this.panelFor(
      error,
      { title: text.heading, body: text.body, action: text.retry },
      [
        { label: text.retry, recovery: { kind: 'retry' }, primary: true },
        { label: copy.backToCart, recovery: { kind: 'navigate', path: PATHS.cart }, primary: false },
      ],
      1,
    );
    this.replaceChildren(this.band(null, null), panel);
  }

  /** The screen could not start a new payment at all (empty cart, ended visit). */
  private renderScreenError(error: AppError, copy: ErrorCopy, icon: ErrorIcon, href: string): void {
    const panel = this.panelFor(
      error,
      copy,
      [{ label: copy.action ?? '', recovery: { kind: 'navigate', path: href }, primary: true }],
      1,
    );
    this.replaceChildren(panel);
  }

  /** Builds a full-screen error from the shared system; retry re-reads where the visit stands. */
  private panelFor(
    error: AppError,
    copy: ErrorCopy,
    actions: readonly ErrorAction[],
    headingLevel: 1 | 2,
  ): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const presentation = presentError(error, {
      strings,
      route: this.route(),
      at: new Date(),
      online: this.service?.online ?? true,
      userAgent: navigator.userAgent,
      copy,
      actions,
    });
    return renderErrorState(
      presentation,
      {
        onRetry: () => void this.reload(),
        onNavigate: (path) => void this.context?.navigate(path),
      },
      { headingLevel },
    );
  }

  private async reload(): Promise<void> {
    const state = await this.service?.load();
    if (state && this.isConnected) this.setState(state);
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
}
