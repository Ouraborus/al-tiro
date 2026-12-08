import type { RecentDifferenceDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../../app/app-menu';
import type { FeatureView, ViewContext } from '../../../app/feature';
import { PATHS } from '../../../app/paths';
import type { SignedOutState, StaffShellState } from './staff-shell-state';
import { fieldProblem, formatCheckedAt, RECENT_DIFFERENCES_LOADING, SIGNED_OUT } from './staff-shell-state';
import { StaffShellService } from './staff-shell.service';
import { clearMerchantState } from '../../../services/merchant-state';
import { renderReceiptLines } from '../receipt-lines';
import { announce, announcer, createBand, el, formatMoney, icon, type AtBottomSheet } from '../../../ui';

/** The panel copy for one difference row, derived from the imported strings. */
type DifferencesCopy = ViewContext['strings']['staff']['home']['differences'];
/** The sheet copy for the receipt behind a difference. */
type ReceiptSheetCopy = DifferencesCopy['receipt'];

type Copy = ViewContext['strings']['staff'];

/**
 * The reviewer's home (`/staff`). The account already signed in at `/entrar`; this screen turns
 * that session into the store to verify at, then shows the short staff home and the evidence.
 * The legacy PIN form stays as the last-resort path for a store token, but a reviewer never sees
 * it: the one login is the front door (ADR-0020).
 */
export class StaffShellView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: StaffShellService | null = null;
  private state: StaffShellState = SIGNED_OUT;
  private storeCodeInput: HTMLInputElement | null = null;
  /** A reviewer's store is being resolved from the account session (no PIN involved). */
  private connecting = false;
  /** What was typed, kept across the re-render a failed sign-in triggers (store code is prefilled). */
  private values = { storeCode: 'demo', pin: '' };
  /** The differences section of the staff home, so its list can be repainted without a re-render. */
  private differencesSection: HTMLElement | null = null;
  /** The bottom sheet that shows the receipt behind a difference; created on first open. */
  private receiptSheetElement: AtBottomSheet | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('staff-shell', 'at-screen');
    this.service = new StaffShellService(context.services);
    const session = this.service.session();
    if (session) {
      this.state = {
        kind: 'signed-in',
        storeName: session.store.name,
        recent: RECENT_DIFFERENCES_LOADING,
      };
      this.render();
      // The evidence is a second read: the staff home opens immediately and the list fills in.
      void this.loadRecent();
      return;
    }
    // A reviewer arrives with the account session (cookie) and no staff token yet: ask the API
    // which store the account verifies at, then continue as signed in. A device with only a
    // legacy staff token (no account) keeps the PIN form, so the old counter flow still works.
    this.state = SIGNED_OUT;
    if (context.services.merchantSession.load()?.merchant.role === 'reviewer') {
      this.connecting = true;
      this.render();
      void this.connectFromAccount();
      return;
    }
    this.render();
  }

  private async connectFromAccount(): Promise<void> {
    const service = this.service;
    const context = this.context;
    if (!service || !context) return;
    const ready = await service.provisionFromAccount();
    this.connecting = false;
    if (!this.isConnected) return;
    if (!ready) {
      // The session expired or the account is no longer a reviewer: the login is the only way in.
      // The local hint goes with it — an unverified hint would auto-forward the next visit back
      // here and bounce the reviewer in a `/staff ↔ /entrar` loop.
      clearMerchantState(context.services);
      void context.navigate(`${PATHS.access}?motivo=sesion&volver=${encodeURIComponent(PATHS.staff)}`, {
        replace: true,
      });
      return;
    }
    const session = service.session();
    if (!session) return;
    this.setState({
      kind: 'signed-in',
      storeName: session.store.name,
      recent: RECENT_DIFFERENCES_LOADING,
    });
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    void this.loadRecent();
  }

  private setState(next: StaffShellState): void {
    this.state = next;
    if (!this.isConnected) return;
    this.render();
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.staff;
    this.differencesSection = null;
    this.receiptSheetElement = null;
    this.replaceChildren(
      this.band(copy),
      this.connecting
        ? this.connectingContent(copy)
        : this.state.kind === 'signed-in'
          ? this.home(copy)
          : this.form(copy),
    );
    this.updateDocumentTitle(copy);
  }

  /**
   * Signing in and out swaps the screen in place, with no router navigation to update the tab
   * title, so a signed-in staff home kept "Entrar como personal" (#255). This path also covers a
   * fresh mount with a session already in `sessionStorage`.
   */
  private updateDocumentTitle(copy: Copy): void {
    const appName = this.context?.strings.app.name;
    if (!appName) return;
    const screenTitle = this.state.kind === 'signed-in' ? copy.home.title : copy.signIn.title;
    document.title = `${screenTitle} · ${appName}`;
  }

  private band(copy: Copy): HTMLElement {
    const context = this.context;
    const state = this.state;
    const actions: HTMLElement[] = [];
    if (state.kind === 'signed-in') {
      const signOut = el('button', 'at-button at-button--ghost at-button--small', copy.home.signOut);
      signOut.type = 'button';
      signOut.addEventListener('click', () => this.signOut());
      actions.push(signOut);
    }
    if (context) actions.push(createMenuTrigger(context.strings, context.openMenu));
    return createBand({
      appName: context?.strings.app.name ?? '',
      className: 'staff-shell__band',
      actions,
      title: this.connecting
        ? copy.loading
        : state.kind === 'signed-in'
          ? copy.home.heading(state.storeName)
          : copy.signIn.heading,
      lede: state.kind === 'signed-in' || this.connecting ? copy.home.lede : copy.signIn.lede,
    });
  }

  /** The brief wait while the reviewer's store is read; never the PIN form, which is not theirs. */
  private connectingContent(copy: Copy): HTMLElement {
    const content = el('div', 'staff-shell__content');
    content.setAttribute('aria-busy', 'true');
    const status = el('p', 'staff-shell__hint');
    status.setAttribute('role', 'status');
    status.textContent = copy.loading;
    content.append(status);
    return content;
  }

  private form(copy: Copy): HTMLElement {
    const state: SignedOutState = this.state.kind === 'signed-out' ? this.state : SIGNED_OUT;
    const form = el('form', 'staff-shell__content staff-shell__form');
    form.noValidate = true;

    const storeCode = this.field(copy.signIn.storeCode, copy.signIn.storeCodeHint, {
      name: 'storeCode',
      autocomplete: 'off',
      enterKeyHint: 'next',
      value: this.values.storeCode,
    });
    this.storeCodeInput = storeCode.input;
    const pin = this.field(copy.signIn.pin, copy.signIn.pinHint, {
      name: 'pin',
      type: 'password',
      inputmode: 'numeric',
      autocomplete: 'current-password',
      pattern: '\\d{4,8}',
      enterKeyHint: 'done',
      value: this.values.pin,
    });

    const error = el('p', 'staff-shell__error');
    error.setAttribute('role', 'status');
    error.hidden = state.error === null;
    if (state.error !== null) error.textContent = copy.signIn.errors[state.error];

    const submit = el(
      'button',
      'at-button at-button--primary at-button--block',
      state.submitting ? copy.signIn.submitting : copy.signIn.submit,
    );
    submit.type = 'submit';
    submit.disabled = state.submitting;
    if (state.submitting) submit.setAttribute('aria-busy', 'true');

    if (state.error !== null && fieldProblem(state.error)) {
      storeCode.input.setAttribute('aria-invalid', 'true');
      pin.input.setAttribute('aria-invalid', 'true');
    }

    form.append(storeCode.field, pin.field, error, submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submit(storeCode.input.value, pin.input.value);
    });
    return form;
  }

  private field(
    label: string,
    hint: string,
    options: {
      readonly name: string;
      readonly type?: string;
      readonly inputmode?: string;
      readonly autocomplete: AutoFill;
      readonly pattern?: string;
      readonly enterKeyHint: string;
      readonly value?: string;
    },
  ): { field: HTMLElement; input: HTMLInputElement } {
    const field = el('div', 'staff-shell__field');
    const id = `staff-${options.name}`;
    const labelNode = el('label', 'staff-shell__label', label);
    labelNode.htmlFor = id;

    const input = el('input', 'staff-shell__input');
    input.id = id;
    input.name = options.name;
    input.type = options.type ?? 'text';
    input.required = true;
    input.autocomplete = options.autocomplete;
    if (options.inputmode) input.inputMode = options.inputmode;
    if (options.pattern) input.pattern = options.pattern;
    if (options.value !== undefined) input.value = options.value;
    input.enterKeyHint = options.enterKeyHint as 'next' | 'done';
    input.setAttribute('aria-describedby', `${id}-hint`);

    const hintNode = el('p', 'staff-shell__hint', hint);
    hintNode.id = `${id}-hint`;
    field.append(labelNode, input, hintNode);
    return { field, input };
  }

  private async submit(storeCode: string, pin: string): Promise<void> {
    if (!this.service || this.state.kind !== 'signed-out' || this.state.submitting) return;
    this.values = { storeCode, pin };
    this.setState({ kind: 'signed-out', submitting: true, error: null });

    const result = await this.service.signIn(storeCode, pin);
    if (!result.ok) {
      this.setState({ kind: 'signed-out', submitting: false, error: result.error });
      this.announceError();
      return;
    }
    this.setState({
      kind: 'signed-in',
      storeName: result.session.store.name,
      recent: RECENT_DIFFERENCES_LOADING,
    });
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    void this.loadRecent();
  }

  /** Move focus to the error so a screen reader reads it, and a sighted user sees what to fix. */
  private announceError(): void {
    const error = this.querySelector<HTMLElement>('.staff-shell__error');
    if (error) {
      error.tabIndex = -1;
      error.focus({ preventScroll: true });
    } else {
      this.storeCodeInput?.focus();
    }
  }

  /**
   * Leaving the staff screens ends the account session too: one login means one sign-out. The
   * router guard would send the next visit to `/entrar` anyway; doing it here keeps the reason
   * visible and clears the staff hint in the same tap.
   */
  private signOut(): void {
    const services = this.context?.services;
    const account = services?.merchantSession.load() ?? null;
    if (services && account !== null) {
      // One login, one sign-out: the account session and every other shared-device trace go too
      // (staff hint, open visit, queued scans), and the next visit starts at the login.
      clearMerchantState(services);
      void services.merchantApi.signOut();
      void this.context?.navigate(PATHS.access, { replace: true });
      return;
    }
    this.service?.signOut();
    // Legacy staff token only: there is no account to close, so the PIN form comes back.
    this.values = { ...this.values, pin: '' };
    this.setState(SIGNED_OUT);
    this.storeCodeInput?.focus();
  }

  private home(copy: Copy): HTMLElement {
    const content = el('div', 'staff-shell__content');
    const action = el('a', 'staff-shell__action');
    action.href = PATHS.staffVerify;
    const text = el('span', 'staff-shell__action-text');
    text.append(el('span', 'staff-shell__action-title', copy.home.verify));
    text.append(el('span', 'staff-shell__action-hint', copy.home.verifyHint));
    action.append(icon('qr-code'), text);

    const checks = el('section', 'staff-shell__checks');
    checks.append(
      el('h2', 'staff-shell__checks-title', copy.home.checks.title),
      el('p', 'staff-shell__checks-body', copy.home.checks.body),
      el('p', 'staff-shell__checks-line', copy.home.checks.none),
    );

    // Evidence under the numbers (#85): the last differences, amount and time, newest first.
    const differences = el('section', 'staff-shell__differences');
    differences.setAttribute('aria-labelledby', 'staff-differences-title');
    const differencesTitle = el('h2', 'staff-shell__differences-title', copy.home.differences.title);
    differencesTitle.id = 'staff-differences-title';
    differences.append(
      differencesTitle,
      el('p', 'staff-shell__differences-body', copy.home.differences.body),
    );

    content.append(action, checks, differences);
    this.differencesSection = differences;
    void this.loadSummary(checks);
    this.paintRecent();
    return content;
  }

  /** The evidence list, repainted in place when the read finishes (no focus is moved). */
  private paintRecent(): void {
    const section = this.differencesSection;
    const context = this.context;
    if (!section || !context || this.state.kind !== 'signed-in') return;
    const copy = context.strings.staff.home.differences;
    section.querySelector('.staff-shell__differences-content')?.remove();

    const content = el('div', 'staff-shell__differences-content');
    const status = announcer('staff-shell__differences-status');
    content.append(status);

    const recent = this.state.recent;
    if (recent.kind === 'loading') {
      const skeletons = el('div', 'staff-shell__differences-skeletons');
      skeletons.setAttribute('aria-hidden', 'true');
      for (let index = 0; index < 2; index += 1) {
        skeletons.append(el('div', 'at-skeleton staff-shell__skeleton-row'));
      }
      content.append(skeletons);
      announce(status, copy.loading);
    } else if (recent.kind === 'unavailable') {
      content.append(
        el('p', 'staff-shell__differences-note', copy.unavailable),
        this.retryButton(copy.retry, () => this.retryRecent()),
      );
      announce(status, copy.unavailable);
    } else if (recent.differences.length === 0) {
      content.append(this.differencesEmpty(copy));
      announce(status, copy.announce(0));
    } else {
      content.append(this.differencesList(recent.differences, copy));
      announce(status, copy.announce(recent.differences.length));
    }
    section.append(content);
  }

  /** A neutral empty state: a store without differences is not a failure and blames no one. */
  private differencesEmpty(copy: DifferencesCopy): HTMLElement {
    const empty = el('div', 'at-empty staff-shell__differences-empty');
    const badge = el('span', 'at-empty__icon');
    badge.append(icon('check'));
    empty.append(badge, el('h3', '', copy.emptyTitle), el('p', 'at-empty__body', copy.emptyBody));
    return empty;
  }

  private differencesList(differences: readonly RecentDifferenceDto[], copy: DifferencesCopy): HTMLElement {
    const list = el('ul', 'at-list staff-shell__differences-list');
    for (const difference of differences) {
      const item = el('li');
      item.append(this.differenceRow(difference, copy));
      list.append(item);
    }
    return list;
  }

  /** The whole 56 px row is the target; its accessible name says the amount, time and action. */
  private differenceRow(difference: RecentDifferenceDto, copy: DifferencesCopy): HTMLElement {
    const row = el('button', 'at-row staff-shell__difference');
    row.type = 'button';
    // A receipt tile is the row's lead (DESIGN.md "Lists"): the row is evidence, not an error.
    const lead = el('span', 'at-row__lead');
    lead.append(icon('receipt'));
    const body = el('span', 'at-row__body');
    body.append(
      el('span', 'at-row__title', formatMoney(difference.totalCentavos)),
      el('span', 'at-row__meta', formatCheckedAt(difference.checkedAt)),
      el('span', 'at-visually-hidden', copy.openReceipt),
    );
    const trail = el('span', 'at-row__trail');
    trail.append(icon('caret-right'));
    row.append(lead, body, trail);
    row.addEventListener('click', () => void this.openReceipt(difference.receiptId));
    return row;
  }

  /** One control for any retry in this panel: it is a read, so a new attempt is always safe. */
  private retryButton(label: string, onRetry: () => void): HTMLElement {
    const retry = el('button', 'at-button at-button--secondary at-button--block', label);
    retry.type = 'button';
    retry.addEventListener('click', onRetry);
    return retry;
  }

  private async loadRecent(): Promise<void> {
    if (!this.service || this.state.kind !== 'signed-in') return;
    const recent = await this.service.differences();
    if (!this.isConnected || this.state.kind !== 'signed-in') return;
    this.state = { ...this.state, recent };
    this.paintRecent();
  }

  private retryRecent(): void {
    if (this.state.kind !== 'signed-in') return;
    this.state = { ...this.state, recent: RECENT_DIFFERENCES_LOADING };
    this.paintRecent();
    void this.loadRecent();
  }

  /**
   * The receipt behind a difference, in a bottom sheet, using the same line renderer as the
   * verify screen. The sheet opens immediately with a loading state and fills in when the read
   * answers; a failure keeps the sheet open with its own retry, never a silent empty sheet.
   */
  private async openReceipt(receiptId: string): Promise<void> {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.staff.home.differences.receipt;
    const sheet = this.receiptSheet(copy);
    const body = sheet.querySelector<HTMLElement>('.staff-shell__receipt-body');
    if (!body) return;

    const status = announcer('staff-shell__receipt-status');
    body.replaceChildren(el('p', 'staff-shell__receipt-note', copy.loading), status);
    sheet.show();
    announce(status, copy.loading);

    const receipt = await this.service?.receipt(receiptId);
    if (!sheet.open || !this.isConnected) return;
    if (!receipt) {
      body.replaceChildren(
        el('p', 'staff-shell__receipt-note', copy.unavailable),
        this.retryButton(copy.retry, () => void this.openReceipt(receiptId)),
      );
      announce(status, copy.unavailable);
      return;
    }

    const content = el('div', 'staff-shell__receipt-content');
    content.append(
      el('p', 'staff-shell__receipt-meta', copy.items(receipt.lines.length)),
      renderReceiptLines(receipt.lines, context.strings.staff.receiptLines),
    );
    const total = el('p', 'staff-shell__receipt-total');
    total.append(
      el('span', 'staff-shell__receipt-total-label', copy.total),
      el('span', 'staff-shell__receipt-total-value', formatMoney(receipt.totalCentavos)),
    );
    content.append(total);
    body.replaceChildren(content, status);
    announce(status, copy.items(receipt.lines.length));
  }

  /** Builds the receipt sheet once per screen; later opens reuse the same dialog. */
  private receiptSheet(copy: ReceiptSheetCopy): AtBottomSheet {
    if (this.receiptSheetElement) return this.receiptSheetElement;

    const sheet = document.createElement('at-bottom-sheet') as AtBottomSheet;
    const dialog = document.createElement('dialog');
    dialog.className = 'staff-shell__receipt';
    dialog.setAttribute('aria-labelledby', 'staff-receipt-title');

    const head = el('div', 'staff-shell__receipt-head');
    const title = el('h2', 'staff-shell__receipt-title', copy.title);
    title.id = 'staff-receipt-title';
    const close = el('button', 'at-button at-button--ghost at-button--small', copy.close);
    close.type = 'button';
    close.addEventListener('click', () => sheet.close());
    head.append(title, close);

    dialog.append(head, el('div', 'staff-shell__receipt-body'));
    sheet.append(dialog);
    this.append(sheet);
    this.receiptSheetElement = sheet;
    return sheet;
  }

  /** The store's recent numbers: the panel that turns "trust me" into "here is what we found". */
  private async loadSummary(card: HTMLElement): Promise<void> {
    const summary = await this.service?.summary();
    if (!this.isConnected || summary === null || summary === undefined) return;
    const line = card.querySelector('.staff-shell__checks-line');
    if (line) {
      line.textContent =
        summary.checks === 0
          ? (this.context?.strings.staff.home.checks.none ?? '')
          : (this.context?.strings.staff.home.checks.line(summary.checks, summary.mismatches) ?? '');
    }
  }
}
