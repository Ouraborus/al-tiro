import { createMenuTrigger } from '../../../app/app-menu';
import type { FeatureView, ViewContext } from '../../../app/feature';
import { PATHS } from '../../../app/paths';
import { logoMarkSvg } from '../../../ui';
import type { SignedOutState, StaffShellState } from './staff-shell-state';
import { fieldProblem, SIGNED_OUT } from './staff-shell-state';
import { StaffShellService } from './staff-shell.service';

type Copy = ViewContext['strings']['staff'];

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
 * Staff entry (`/staff`). One screen, two states: the sign-in form until the store PIN is
 * accepted, then the short staff home. The session lives in `sessionStorage`, so a reload keeps
 * staff inside and closing the tab signs them out.
 */
export class StaffShellView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: StaffShellService | null = null;
  private state: StaffShellState = SIGNED_OUT;
  private storeCodeInput: HTMLInputElement | null = null;
  /** What was typed, kept across the re-render a failed sign-in triggers (store code is prefilled). */
  private values = { storeCode: 'demo', pin: '' };

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('staff-shell');
    this.service = new StaffShellService(context.services);
    const session = this.service.session();
    this.state = session ? { kind: 'signed-in', storeName: session.store.name } : SIGNED_OUT;
    this.render();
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
    this.replaceChildren(
      this.band(copy),
      this.state.kind === 'signed-in' ? this.home(copy) : this.form(copy),
    );
  }

  private band(copy: Copy): HTMLElement {
    const band = el('header', 'at-band staff-shell__band');
    const top = el('div', 'at-band__top');
    const wordmark = el('span', 'at-wordmark');
    wordmark.innerHTML = logoMarkSvg;
    wordmark.append(this.context?.strings.app.name ?? '');

    const actions = el('div', 'at-band__actions');
    if (this.state.kind === 'signed-in') {
      const signOut = el('button', 'at-button at-button--ghost at-button--small', copy.home.signOut);
      signOut.type = 'button';
      signOut.addEventListener('click', () => this.signOut());
      actions.append(signOut);
    }
    if (this.context) actions.append(createMenuTrigger(this.context.strings, this.context.openMenu));
    top.append(wordmark, actions);
    band.append(top);

    const body = el('div', 'at-band__body');
    const heading = el(
      'h1',
      'at-display',
      this.state.kind === 'signed-in' ? copy.home.heading(this.state.storeName) : copy.signIn.heading,
    );
    heading.tabIndex = -1;
    body.append(heading);
    body.append(
      el('p', 'at-band__lede', this.state.kind === 'signed-in' ? copy.home.lede : copy.signIn.lede),
    );
    band.append(body);
    return band;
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
    this.setState({ kind: 'signed-in', storeName: result.session.store.name });
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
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

  private signOut(): void {
    this.service?.signOut();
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
    content.append(action);

    const checks = el('section', 'staff-shell__checks');
    checks.append(
      el('h2', 'staff-shell__checks-title', copy.home.checks.title),
      el('p', 'staff-shell__checks-body', copy.home.checks.body),
      el('p', 'staff-shell__checks-line', copy.home.checks.none),
    );
    content.append(checks);
    void this.loadSummary(checks);
    return content;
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
