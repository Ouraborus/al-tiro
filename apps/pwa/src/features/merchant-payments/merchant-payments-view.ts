import type { PaymentAccountDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import {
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
import { logoMarkSvg } from '../../ui';
import {
  accountPhase,
  fieldsProblem,
  formatOverlapDeadline,
  type ConnectFields,
  type PaymentsError,
  type PaymentsState,
} from './merchant-payments-state';
import { PaymentsService } from './merchant-payments.service';

type Copy = ViewContext['strings']['merchantPayments'];
type Phase = 'suspended' | 'pending' | 'processing' | 'error' | 'live';
type FieldName = keyof ConnectFields;

const EMPTY_FIELDS: ConnectFields = {
  apiKey: '',
  webhookSecret: '',
  apiKeyId: '',
  bankAccountId: '',
};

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

const BADGE_TONES: Record<Phase, string> = {
  suspended: 'at-badge at-badge--danger',
  pending: 'at-badge at-badge--waiting at-badge--live',
  processing: 'at-badge at-badge--waiting at-badge--live',
  error: 'at-badge at-badge--danger',
  live: 'at-badge at-badge--brand',
};

/**
 * `/alta` step 2 (`/alta/pagos/:storeId`): the merchant pastes Al Tiro's webhook URL into pey,
 * hands over the key and the signing secret once, and follows pey's CoDi activation.
 *
 * After the credentials are stored the screen never shows them again: it only mirrors the state
 * `PaymentAccountDto` reports. `paymentMode: 'live'` is the only "charges are real" signal.
 */
export class MerchantPaymentsView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: PaymentsService | null = null;
  private state: PaymentsState = { kind: 'loading' };
  private fields: ConnectFields = EMPTY_FIELDS;
  private copyTimer: ReturnType<typeof setTimeout> | undefined;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('merchant-payments');
    this.service = new PaymentsService(context.services);
    if (!this.service.session()) {
      void context.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
      return;
    }
    this.render();
    void this.load();
  }

  disconnectedCallback(): void {
    clearTimeout(this.copyTimer);
  }

  private get storeId(): string {
    return this.context?.params['storeId'] ?? '';
  }

  private async load(): Promise<void> {
    const service = this.service;
    if (!service) return;
    this.setState({ kind: 'loading' });

    const result = await service.load(this.storeId);
    if (!this.isConnected) return;
    if (!result.ok) {
      if ('failure' in result) this.fail(result.failure);
      else this.fail('session');
      return;
    }
    this.setState(this.stateFor(result.account));
  }

  /** An account that exists but is not connected starts on the credentials form. */
  private stateFor(account: PaymentAccountDto): PaymentsState {
    return account.connected ? this.statusFor(account) : this.connectFormFor(account);
  }

  private statusFor(account: PaymentAccountDto): Extract<PaymentsState, { kind: 'status' }> {
    return {
      kind: 'status',
      account,
      refreshing: false,
      error: null,
      checked: false,
      saved: false,
      rotated: false,
      confirmingDisconnect: false,
      disconnecting: false,
    };
  }

  private connectFormFor(account: PaymentAccountDto): PaymentsState {
    // The webhook URL is derivable from the store and shown before connecting; without it the
    // merchant cannot configure pey, so this is a real error, not a blank step.
    if (account.webhookUrl === null) {
      // The URL is derivable from the store; without it the merchant cannot configure pey.
      return {
        kind: 'error',
        error: appError({ kind: 'unavailable', code: 'webhook-url-missing' }),
      };
    }
    return { kind: 'form', account, mode: 'connect', submitting: false, error: null };
  }

  private fail(error: AppError | 'session'): void {
    if (error === 'session') {
      void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
      return;
    }
    this.setState({ kind: 'error', error });
  }

  private setState(next: PaymentsState): void {
    const before = this.state;
    this.state = next;
    if (!this.isConnected) return;
    this.render();
    this.announce(before, next);
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.merchantPayments;
    this.replaceChildren(this.band(copy), this.body(copy));
  }

  private band(copy: Copy): HTMLElement {
    const band = el('header', 'at-band merchant-payments__band');
    const top = el('div', 'at-band__top');
    const wordmark = el('span', 'at-wordmark');
    wordmark.innerHTML = logoMarkSvg;
    wordmark.append(this.context?.strings.app.name ?? '');
    const back = el('a', 'at-icon-button merchant-payments__back');
    back.href = PATHS.merchantOnboarding;
    back.setAttribute('aria-label', copy.back);
    back.append(icon('arrow-left'));
    const actions = el('div', 'at-band__actions');
    actions.append(back);
    if (this.context) actions.append(createMenuTrigger(this.context.strings, this.context.openMenu));
    top.append(wordmark, actions);
    band.append(top);

    const body = el('div', 'at-band__body');
    const h1 = el('h1', 'at-display', copy.heading);
    h1.tabIndex = -1;
    body.append(h1, el('p', 'at-band__lede', copy.lede));
    band.append(body);
    return band;
  }

  private body(copy: Copy): HTMLElement {
    if (this.state.kind === 'loading') {
      const content = el('div', 'merchant-payments__content');
      content.setAttribute('aria-busy', 'true');
      const title = el('p', 'merchant-payments__loading', copy.loading);
      title.setAttribute('role', 'status');
      const skeleton = el('div', 'at-surface merchant-payments__skeleton');
      skeleton.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 3; i++) skeleton.append(el('span', 'at-skeleton merchant-payments__skeleton-line'));
      content.append(title, skeleton);
      return content;
    }
    if (this.state.kind === 'error') return this.errorBody(copy, this.state.error);
    if (this.state.kind === 'form') return this.formBody(copy, this.state);
    return this.statusBody(copy, this.state);
  }

  /* ---------- Not connected: webhook URL + one-time credentials ---------- */

  private formBody(copy: Copy, state: Extract<PaymentsState, { kind: 'form' }>): HTMLElement {
    const rotate = state.mode === 'rotate';
    const content = el('div', 'merchant-payments__content merchant-payments__form');
    if (rotate) {
      // Explain the overlap window *before* the merchant sends the new credentials.
      content.append(this.rotateExplanation(copy));
      content.append(el('p', 'merchant-payments__note', copy.rotate.notice));
    } else {
      content.append(this.webhookSection(copy, state.account.webhookUrl ?? ''), this.activationNote(copy));
    }

    const error = el('p', 'merchant-payments__error');
    error.setAttribute('role', 'status');
    error.hidden = state.error === null;
    if (state.error !== null) error.textContent = this.errorText(copy, state.error);

    const submit = el(
      'button',
      'at-button at-button--primary at-button--block merchant-payments__submit',
      state.submitting
        ? rotate
          ? copy.rotate.submitting
          : copy.submitting
        : rotate
          ? copy.rotate.submit
          : copy.submit,
    );
    submit.type = 'submit';
    submit.disabled = state.submitting;
    if (state.submitting) submit.setAttribute('aria-busy', 'true');

    const form = el('form', 'merchant-payments__form-fields');
    form.noValidate = true;
    form.append(...this.fieldsNodes(copy));
    if (rotate) {
      form.id = 'merchant-payments-rotate-form';
      form.setAttribute('aria-labelledby', 'merchant-payments-rotate-heading');
    }
    form.append(error);
    // A failed rotation leaves the current key in force: say so under the error.
    if (rotate && state.error !== null) {
      form.append(el('p', 'merchant-payments__note merchant-payments__rotate-kept', copy.rotate.kept));
    }
    form.append(submit);
    if (rotate) form.append(this.rotateCancel(copy, state.submitting));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void (rotate ? this.rotate() : this.connect());
    });
    content.append(form);
    return content;
  }

  private rotateExplanation(copy: Copy): HTMLElement {
    const section = el('section', 'merchant-payments__rotate at-surface');
    const heading = el('h2', 'merchant-payments__section-title merchant-payments__rotate-heading');
    heading.id = 'merchant-payments-rotate-heading';
    heading.textContent = copy.rotate.heading;
    heading.tabIndex = -1;
    const points = el('ul', 'merchant-payments__rotate-points');
    for (const point of copy.rotate.points) points.append(el('li', '', point));
    section.append(heading, points);
    return section;
  }

  private rotateCancel(copy: Copy, disabled: boolean): HTMLButtonElement {
    const cancel = el(
      'button',
      'at-button at-button--secondary at-button--block merchant-payments__rotate-cancel',
      copy.rotate.cancel,
    );
    cancel.type = 'button';
    cancel.disabled = disabled;
    cancel.addEventListener('click', () => this.cancelRotate());
    return cancel;
  }

  private fieldsNodes(copy: Copy): HTMLElement[] {
    const nodes: HTMLElement[] = [];
    const add = (
      name: FieldName,
      label: string,
      hint: string,
      type: 'text' | 'password',
      autocomplete: 'off',
    ) => {
      nodes.push(this.secretField(name, label, hint, type, autocomplete));
    };
    add('apiKey', copy.fields.apiKey, copy.fields.apiKeyHint, 'text', 'off');
    add('webhookSecret', copy.fields.webhookSecret, copy.fields.webhookSecretHint, 'password', 'off');
    add('apiKeyId', copy.fields.apiKeyId, copy.fields.apiKeyIdHint, 'text', 'off');
    add('bankAccountId', copy.fields.bankAccountId, copy.fields.bankAccountIdHint, 'text', 'off');
    return nodes;
  }

  private secretField(
    name: FieldName,
    label: string,
    hint: string,
    type: 'text' | 'password',
    autocomplete: 'off',
  ): HTMLElement {
    const field = el('div', 'merchant-payments__field');
    const id = `merchant-payments-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
    const labelNode = el('label', 'merchant-payments__label', label);
    labelNode.htmlFor = id;
    const hintNode = el('p', 'merchant-payments__hint', hint);
    hintNode.id = `${id}-hint`;
    const input = el('input', 'merchant-payments__input');
    input.id = id;
    input.name = name;
    input.type = type;
    input.autocomplete = autocomplete;
    input.maxLength = 512;
    input.value = this.fields[name];
    input.setAttribute('aria-describedby', hintNode.id);
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocapitalize', 'none');
    input.spellcheck = false;
    input.addEventListener('input', () => {
      this.fields = { ...this.fields, [name]: input.value };
    });
    field.append(labelNode, hintNode, input);
    return field;
  }

  private webhookSection(copy: Copy, url: string): HTMLElement {
    const section = el('section', 'merchant-payments__webhook at-surface');
    section.append(el('h2', 'merchant-payments__section-title', copy.webhook.heading));
    section.append(el('p', 'merchant-payments__section-body', copy.webhook.body));

    const urlRow = el('div', 'merchant-payments__url-row');
    const urlNode = el('code', 'merchant-payments__url', url);
    urlRow.append(urlNode);
    section.append(urlRow);

    const feedback = el('span', 'merchant-payments__copy-feedback');
    feedback.id = 'merchant-payments-copy-feedback';
    feedback.setAttribute('role', 'status');
    const copyButton = el(
      'button',
      'at-button at-button--secondary merchant-payments__copy',
      copy.webhook.copy,
    );
    copyButton.type = 'button';
    copyButton.setAttribute('aria-describedby', feedback.id);
    copyButton.addEventListener('click', () => void this.copyWebhook(url, copy, feedback));
    section.append(copyButton, feedback);
    return section;
  }

  private async copyWebhook(url: string, copy: Copy, feedback: HTMLElement): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      feedback.textContent = copy.webhook.copied;
    } catch {
      // Clipboard can be denied or unavailable (insecure context): say how to copy it by hand.
      feedback.textContent = copy.webhook.copyFailed;
    }
    clearTimeout(this.copyTimer);
    this.copyTimer = setTimeout(() => {
      feedback.textContent = '';
    }, 2_500);
  }

  /* ---------- Connected: follow the CoDi activation ---------- */

  private statusBody(copy: Copy, state: Extract<PaymentsState, { kind: 'status' }>): HTMLElement {
    const phase = accountPhase(state.account);
    const status = copy.states[phase === 'demo' ? 'pending' : phase];
    const content = el('div', 'merchant-payments__content merchant-payments__status');
    content.dataset['phase'] = phase;

    const card = el('section', 'at-surface merchant-payments__status-card');
    if (phase === 'live') {
      const celebrate = el('span', 'merchant-payments__celebrate');
      celebrate.append(icon('check-circle'));
      card.append(celebrate);
    }
    const badge = el('span', BADGE_TONES[phase === 'demo' ? 'pending' : phase], status.badge);
    card.append(badge);
    const heading = el('h2', 'merchant-payments__status-title', status.heading);
    heading.tabIndex = -1;
    card.append(heading, el('p', 'merchant-payments__section-body', status.body));
    // The server says why it cannot charge (rejected key, CoDi error): tell the merchant the fix.
    const reason = state.account.suspensionReason;
    if (reason !== null) {
      card.append(el('p', 'merchant-payments__reason', copy.suspensionReasons[reason]));
    }
    if (state.saved) card.append(el('p', 'merchant-payments__note', copy.saved));
    if (state.checked) {
      const checked = el('p', 'merchant-payments__checked', copy.checked);
      checked.setAttribute('role', 'status');
      checked.tabIndex = -1;
      card.append(checked);
    }
    // The window the retired webhook secret stays valid: exactly when it stops (issue #109).
    const retiredAt = state.account.previousWebhookSecretExpiresAt;
    if (state.rotated) {
      const rotated = el(
        'p',
        'merchant-payments__rotated',
        retiredAt === null
          ? copy.rotate.successNoDeadline
          : copy.rotate.success(formatOverlapDeadline(retiredAt)),
      );
      rotated.setAttribute('role', 'status');
      rotated.tabIndex = -1;
      card.append(rotated);
    } else if (retiredAt !== null) {
      // Still inside the overlap window after the one-shot note is gone: keep the deadline visible.
      card.append(
        el('p', 'merchant-payments__overlap', copy.rotate.overlap(formatOverlapDeadline(retiredAt))),
      );
    }
    const error = el('p', 'merchant-payments__error');
    error.setAttribute('role', 'status');
    error.hidden = state.error === null;
    if (state.error !== null) error.textContent = this.errorText(copy, state.error);
    card.append(error);

    if (phase === 'pending' || phase === 'processing' || phase === 'demo') {
      card.append(this.activationNote(copy));
    }
    content.append(card);

    const actions = el('div', 'merchant-payments__actions');
    const record = this.service?.storeRecord() ?? null;
    const store = record && record.id === this.storeId ? record : null;

    if (phase === 'live') {
      if (store) {
        const entry = el('a', 'at-button at-button--primary at-button--block', copy.entry);
        entry.href = store.entryPath;
        actions.append(entry);
      } else {
        // The device does not remember which store this was: the way on is the store form.
        const back = el('a', 'at-button at-button--primary at-button--block', copy.back);
        back.href = PATHS.merchantOnboarding;
        actions.append(back);
      }
      actions.append(this.rotateAction(copy, state.account));
      actions.append(this.metricsAction(copy));
      content.append(actions);
      return content;
    }

    const refresh = el(
      'button',
      'at-button at-button--primary at-button--block merchant-payments__refresh',
      state.refreshing ? copy.refreshing : copy.refresh,
    );
    refresh.type = 'button';
    refresh.disabled = state.refreshing;
    if (state.refreshing) refresh.setAttribute('aria-busy', 'true');
    refresh.addEventListener('click', () => void this.refresh());
    actions.append(refresh);

    // Rotation replaces the key and keeps the retired webhook secret alive for in-flight
    // payments: the entry point stays visible on every connected phase, including suspended.
    actions.append(this.rotateAction(copy, state.account));

    if (store) {
      const entry = el('a', 'at-button at-button--secondary at-button--block', copy.entry);
      entry.href = store.entryPath;
      actions.append(entry);
    }
    actions.append(this.metricsAction(copy));

    if (state.confirmingDisconnect) {
      actions.append(this.disconnectConfirm(copy, state));
      content.append(actions);
      return content;
    }

    // Offboarding is destructive and not undoable from the screen: always behind a confirmation.
    const disconnect = el(
      'button',
      'at-button at-button--danger at-button--block merchant-payments__disconnect',
      state.disconnecting ? copy.disconnecting : copy.disconnect,
    );
    disconnect.type = 'button';
    disconnect.disabled = state.disconnecting;
    if (state.disconnecting) disconnect.setAttribute('aria-busy', 'true');
    disconnect.addEventListener('click', () => this.startDisconnect());
    actions.append(disconnect);

    content.append(actions);
    return content;
  }

  /** Offboarding confirmation: says exactly what is deleted before deleting it. */
  private disconnectConfirm(copy: Copy, state: Extract<PaymentsState, { kind: 'status' }>): HTMLElement {
    const box = el('section', 'merchant-payments__confirm at-surface');
    const heading = el('h2', 'merchant-payments__section-title', copy.disconnectConfirm.heading);
    heading.tabIndex = -1;
    box.append(heading, el('p', 'merchant-payments__section-body', copy.disconnectConfirm.body));

    const confirm = el(
      'button',
      'at-button at-button--danger at-button--block merchant-payments__confirm-disconnect',
      state.disconnecting ? copy.disconnecting : copy.disconnectConfirm.confirm,
    );
    confirm.type = 'button';
    confirm.disabled = state.disconnecting;
    if (state.disconnecting) confirm.setAttribute('aria-busy', 'true');
    confirm.addEventListener('click', () => void this.confirmDisconnect());

    const cancel = el(
      'button',
      'at-button at-button--secondary at-button--block merchant-payments__cancel-disconnect',
      copy.disconnectConfirm.cancel,
    );
    cancel.type = 'button';
    cancel.disabled = state.disconnecting;
    cancel.addEventListener('click', () => this.cancelDisconnect());

    box.append(confirm, cancel);
    return box;
  }

  private startDisconnect(): void {
    if (this.state.kind !== 'status' || this.state.disconnecting) return;
    this.setState({ ...this.state, confirmingDisconnect: true, error: null });
  }

  private cancelDisconnect(): void {
    if (this.state.kind !== 'status' || this.state.disconnecting) return;
    this.setState({ ...this.state, confirmingDisconnect: false, error: null });
  }

  private async confirmDisconnect(): Promise<void> {
    const service = this.service;
    if (!service || this.state.kind !== 'status' || this.state.disconnecting) return;
    this.setState({ ...this.state, confirmingDisconnect: false, disconnecting: true, error: null });

    const result = await service.disconnect(this.storeId);
    if (!this.isConnected) return;
    if (!result.ok) {
      if (result.error === 'session') {
        this.fail('session');
        return;
      }
      this.setState({ ...this.state, disconnecting: false, error: result.error });
      return;
    }
    // The account is gone: back to the connect form (the webhook URL stays on screen).
    this.fields = EMPTY_FIELDS;
    this.setState(this.stateFor(result.account));
  }

  /** The dashboard is readable while the store is still simulated too: demo sales count. */
  private metricsAction(copy: Copy): HTMLAnchorElement {
    const metrics = el('a', 'at-button at-button--ghost at-button--block', copy.metrics);
    // Preselect this store in `/panel`; the dashboard re-reads the list and ignores foreign ids.
    metrics.href = PATHS.merchantMetricsFor(this.storeId);
    return metrics;
  }

  private activationNote(copy: Copy): HTMLElement {
    const note = el('section', 'merchant-payments__activation');
    note.append(el('h2', 'merchant-payments__section-title', copy.activation.heading));
    note.append(el('p', 'merchant-payments__section-body', copy.activation.body));
    return note;
  }

  /* ---------- Errors ---------- */

  /** The step could not be read at all: a full error state from the shared system (ADR-0015). */
  private errorBody(copy: Copy, error: AppError): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const offline = error.kind === 'offline';
    const storeNotFound = error.code === 'store-not-found';
    const detail: ErrorCopy = {
      title: copy.errorHeading,
      body: this.errorText(copy, this.paymentsKey(error)),
    };
    const back: ErrorAction = {
      label: copy.back,
      recovery: { kind: 'navigate', path: PATHS.merchantOnboarding },
      primary: false,
    };
    const actions: ErrorAction[] = storeNotFound
      ? [{ ...back, primary: true }]
      : [{ label: copy.refresh, recovery: { kind: 'retry' }, primary: true }, back];
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.merchantOnboarding : location.pathname,
      at: new Date(),
      online: this.context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy: detail,
      icon: (offline ? 'offline' : 'warning') as ErrorIcon,
      actions,
    });
    const panel = renderErrorState(
      presentation,
      {
        onRetry: () => void this.load(),
        onNavigate: (path) => void this.context?.navigate(path),
      },
      { headingLevel: 2, retryOnOnline: offline, showSupport: !offline && !storeNotFound },
    );
    // Keep the legacy class used by the screen's layout and its tests.
    panel.classList.add('merchant-payments__empty', 'merchant-payments__error');
    return panel;
  }

  /** The copy key for a fatal classification. */
  private paymentsKey(error: AppError): PaymentsError {
    if (error.kind === 'offline') return 'offline';
    if (error.code === 'store-not-found') return 'storeNotFound';
    if (error.code === 'store-not-connected') return 'notConnected';
    if (error.code === 'webhook-url-missing') return 'webhook';
    return 'unavailable';
  }

  private async connect(): Promise<void> {
    const service = this.service;
    if (!service || this.state.kind !== 'form' || this.state.submitting) return;
    this.syncFieldsFromDom();

    const problem = fieldsProblem(this.fields);
    if (problem) {
      this.setState({ ...this.state, error: problem, submitting: false });
      this.focusField(problem);
      return;
    }
    this.setState({ ...this.state, submitting: true, error: null });

    const result = await service.connect(this.storeId, this.fields);
    if (!this.isConnected) return;
    if (!result.ok) {
      if (result.error === 'session') {
        this.fail('session');
        return;
      }
      // Keep the form (and what was typed) so the merchant can fix it and retry.
      this.setState({ ...this.state, submitting: false, error: result.error });
      return;
    }
    // The secrets are no longer needed: forget them before rendering the stored state.
    this.fields = EMPTY_FIELDS;
    this.setState({ ...this.statusFor(result.account), saved: true });
  }

  /** The rotation entry point on the connected screen (issue #109). */
  private rotateAction(copy: Copy, account: PaymentAccountDto): HTMLButtonElement {
    const action = el(
      'button',
      'at-button at-button--secondary at-button--block merchant-payments__rotate-action',
      copy.rotate.action,
    );
    action.type = 'button';
    action.addEventListener('click', () => this.startRotate(account));
    return action;
  }

  private startRotate(account: PaymentAccountDto): void {
    // The two IDs are not secrets and are kept on file; the key and the webhook secret cannot be
    // read back, so the merchant pastes the new pair. The API keeps the IDs when they are omitted.
    this.fields = {
      apiKey: '',
      webhookSecret: '',
      apiKeyId: account.apiKeyId ?? '',
      bankAccountId: account.bankAccountId ?? '',
    };
    this.setState({ kind: 'form', account, mode: 'rotate', submitting: false, error: null });
  }

  private cancelRotate(): void {
    if (this.state.kind !== 'form' || this.state.mode !== 'rotate') return;
    this.fields = EMPTY_FIELDS;
    this.setState(this.statusFor(this.state.account));
  }

  private async rotate(): Promise<void> {
    const service = this.service;
    if (!service || this.state.kind !== 'form' || this.state.mode !== 'rotate' || this.state.submitting) {
      return;
    }
    this.syncFieldsFromDom();

    const problem = fieldsProblem(this.fields);
    if (problem) {
      this.setState({ ...this.state, error: problem, submitting: false });
      this.focusField(problem);
      return;
    }
    this.setState({ ...this.state, submitting: true, error: null });

    const result = await service.rotate(this.storeId, this.fields);
    if (!this.isConnected) return;
    if (!result.ok) {
      if (result.error === 'session') {
        this.fail('session');
        return;
      }
      // Nothing changed: the current key is still in force. Keep the form and what was typed.
      this.setState({ ...this.state, submitting: false, error: result.error });
      return;
    }
    this.fields = EMPTY_FIELDS;
    // One-shot note with the exact instant the retired webhook secret stops accepting deliveries.
    this.setState({ ...this.statusFor(result.account), rotated: true });
  }

  private async refresh(): Promise<void> {
    const service = this.service;
    if (!service || this.state.kind !== 'status' || this.state.refreshing) return;
    const before = accountPhase(this.state.account);
    this.setState({ ...this.state, refreshing: true, error: null });

    const result = await service.refresh(this.storeId);
    if (!this.isConnected) return;
    if (!result.ok) {
      if (result.error === 'session') {
        this.fail('session');
        return;
      }
      // A refresh that failed keeps the last known state on screen with the failure inline.
      this.setState({ ...this.state, refreshing: false, error: result.error });
      return;
    }
    const after = accountPhase(result.account);
    this.setState({
      ...this.statusFor(result.account),
      // A refresh keeps the one-shot notes off; the overlap deadline (if any) stays visible.
      checked: after === before,
    });
  }

  private syncFieldsFromDom(): void {
    for (const name of Object.keys(EMPTY_FIELDS) as FieldName[]) {
      const input = this.querySelector<HTMLInputElement>(`input[name="${name}"]`);
      if (input) this.fields = { ...this.fields, [name]: input.value };
    }
  }

  private focusField(name: FieldName): void {
    const input = this.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    if (!input) return;
    for (const marked of this.querySelectorAll<HTMLInputElement>('[aria-invalid="true"]')) {
      marked.removeAttribute('aria-invalid');
    }
    input.setAttribute('aria-invalid', 'true');
    input.focus({ preventScroll: true });
  }

  private announce(before: PaymentsState, next: PaymentsState): void {
    if (next.kind === 'status') {
      const phase = accountPhase(next.account);
      // A successful rotation is a one-shot confirmation that outranks the phase change focus
      // (the deadline is the point of this transition).
      if (next.rotated) {
        this.querySelector<HTMLElement>('.merchant-payments__rotated')?.focus({ preventScroll: true });
        return;
      }
      const previousPhase = before.kind === 'status' ? accountPhase(before.account) : null;
      // A new phase is a real state change: move focus to its heading so it is announced.
      if (previousPhase !== phase) {
        this.focusStatusTitle();
        return;
      }
      // Opening the offboarding confirmation moves focus to what it will delete.
      if (next.confirmingDisconnect && before.kind === 'status' && !before.confirmingDisconnect) {
        this.querySelector<HTMLElement>(
          '.merchant-payments__confirm .merchant-payments__section-title',
        )?.focus({ preventScroll: true });
        return;
      }
      if (next.checked) {
        this.querySelector<HTMLElement>('.merchant-payments__checked')?.focus({ preventScroll: true });
        return;
      }
      if (next.error !== null && before.kind === 'status' && before.error === null) {
        this.querySelector<HTMLElement>('.merchant-payments__error')?.focus({ preventScroll: true });
      }
      return;
    }
    if (next.kind === 'error' && before.kind !== 'error') {
      this.focusStatusTitle();
      return;
    }
    // The rotation form replaced the status: move focus to its heading so the change is announced.
    if (next.kind === 'form' && next.mode === 'rotate' && before.kind === 'status') {
      this.querySelector<HTMLElement>('.merchant-payments__rotate-heading')?.focus({
        preventScroll: true,
      });
      return;
    }
    // Offboarding finished: the connect form is the next step, so put the cursor in it.
    if (next.kind === 'form' && before.kind === 'status') {
      this.querySelector<HTMLElement>('input[name="apiKey"]')?.focus({ preventScroll: true });
      return;
    }
    if (next.kind === 'form' && next.error !== null && before.kind === 'form' && before.error === null) {
      const field = this.querySelector<HTMLElement>('[aria-invalid="true"]');
      (field ?? this.querySelector<HTMLElement>('.merchant-payments__error'))?.focus({
        preventScroll: true,
      });
    }
  }

  private focusStatusTitle(): void {
    this.querySelector<HTMLElement>('.merchant-payments__status-title')?.focus({ preventScroll: true });
  }

  private errorText(copy: Copy, error: PaymentsError): string {
    return copy.errors[error];
  }
}
