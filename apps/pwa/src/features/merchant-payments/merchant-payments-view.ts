import type { PaymentAccountDto } from '@al-tiro/contracts';
import {
  appError,
  presentError,
  renderErrorState,
  type AppError,
  type ErrorAction,
  type ErrorCopy,
  type ErrorIcon,
} from '../../app/errors';
import { merchantDemoMode } from '../../app/demo-mode';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { createMenuTrigger } from '../../app/app-menu';
import { el } from '../../ui';
import { announceStateChange } from './merchant-payments-focus';
import {
  accountPhase,
  fieldsProblem,
  type ConnectFields,
  type PaymentsError,
  type PaymentsState,
} from './merchant-payments-state';
import {
  activationNote,
  credentialFields,
  hackathonNote,
  inlineError,
  loadingBody,
  paymentsBand,
  rotateExplanation,
  statusActions,
  statusCard,
  webhookSection,
  type FieldName,
  type PaymentsCopy as Copy,
} from './merchant-payments-sections';
import { PaymentsService } from './merchant-payments.service';

const EMPTY_FIELDS: ConnectFields = {
  apiKey: '',
  webhookSecret: '',
  apiKeyId: '',
  bankAccountId: '',
};

const FIELD_NAMES = Object.keys(EMPTY_FIELDS) as FieldName[];

/**
 * `/alta` step 2 (`/alta/pagos/:storeId`): the merchant pastes Al Tiro's webhook URL into pey,
 * hands over the key and the signing secret once, and follows pey's CoDi activation.
 *
 * The view owns state transitions, service calls and listeners; the DOM sections live in
 * `merchant-payments-sections.ts` (pure builders) and the focus rules in
 * `merchant-payments-focus.ts`, so this file stays a readable screen orchestrator (#184).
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
    this.classList.add('merchant-payments', 'at-screen');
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
    // The shell's demo-mode notice follows what the API says about this store (#213).
    // HACKATHON(#31): remove after Hackatón México 2026
    if ('account' in next) this.context?.services.bus.emit('demo-mode', merchantDemoMode([next.account]));
    this.render();
    // The first data render replaced the heading the router had focused on the loading paint:
    // land on the screen heading so focus never falls back to `document.body` (#255). Later
    // renders are state changes the user caused, so `announceStateChange` owns the focus.
    if (before.kind === 'loading' && next.kind !== 'loading') {
      this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
      return;
    }
    announceStateChange(this, before, next);
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.merchantPayments;
    this.replaceChildren(
      paymentsBand(copy, context.strings.app.name, createMenuTrigger, context.openMenu, context.strings),
      this.body(copy),
    );
  }

  private body(copy: Copy): HTMLElement {
    if (this.state.kind === 'loading') return loadingBody(copy);
    if (this.state.kind === 'error') return this.errorBody(copy, this.state.error);
    if (this.state.kind === 'form') return this.formBody(copy, this.state);
    return this.statusBody(copy, this.state);
  }

  /* ---------- Not connected: webhook URL + one-time credentials ---------- */

  private formBody(copy: Copy, state: Extract<PaymentsState, { kind: 'form' }>): HTMLElement {
    const rotate = state.mode === 'rotate';
    // HACKATHON(#31): remove after Hackatón México 2026
    const demo = !state.account.livePaymentsAllowed;
    // The instructions stay before the form in the source (the phone order); from 64rem the grid
    // moves them to the aside and the form to the wider main column (#371).
    const content = el('div', 'merchant-payments__content merchant-payments__form at-split');
    const url = state.account.webhookUrl ?? '';
    if (rotate) {
      // Explain the overlap window *before* the merchant sends the new credentials.
      content.append(rotateExplanation(copy, demo));
      if (!demo) content.append(el('p', 'merchant-payments__note', copy.rotate.notice));
    } else {
      // Before the merchant pastes anything, say whether this is the real thing or the demo.
      content.append(
        webhookSection(copy, url, (feedback) => void this.copyWebhook(url, copy, feedback)),
        demo ? hackathonNote(copy) : activationNote(copy),
      );
    }

    const submit = el(
      'button',
      'at-button at-button--primary at-button--block merchant-payments__submit',
      state.submitting
        ? rotate
          ? copy.rotate.submitting
          : demo
            ? copy.hackathon.submitting
            : copy.submitting
        : rotate
          ? copy.rotate.submit
          : demo
            ? copy.hackathon.submit
            : copy.submit,
    );
    submit.type = 'submit';
    submit.disabled = state.submitting;
    if (state.submitting) submit.setAttribute('aria-busy', 'true');

    const form = el('form', 'merchant-payments__form-fields');
    form.noValidate = true;
    form.append(...credentialFields(copy, this.fields, this.onFieldInput));
    if (rotate) {
      form.id = 'merchant-payments-rotate-form';
      form.setAttribute('aria-labelledby', 'merchant-payments-rotate-heading');
    }
    form.append(inlineError(copy, state.error, this.errorText));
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
    const content = el('div', 'merchant-payments__content merchant-payments__status at-split');
    content.dataset['phase'] = phase;
    const record = this.service?.storeRecord() ?? null;
    const store = record && record.id === this.storeId ? record : null;
    const actions = statusActions(copy, phase, state, {
      store,
      storeId: this.storeId,
      onRefresh: () => void this.refresh(),
      onRotate: (account) => this.startRotate(account),
      onStartDisconnect: () => this.startDisconnect(),
      onConfirmDisconnect: () => void this.confirmDisconnect(),
      onCancelDisconnect: () => this.cancelDisconnect(),
    });
    actions.classList.add('at-split__aside');
    content.append(statusCard(copy, state, this.errorText), actions);
    return content;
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
    for (const name of FIELD_NAMES) {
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

  private readonly onFieldInput = (name: FieldName, value: string): void => {
    this.fields = { ...this.fields, [name]: value };
  };

  private readonly errorText = (copy: Copy, error: PaymentsError): string => copy.errors[error];
}
