import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { logoMarkSvg } from '../../ui';
import { EMPTY_AUTH, type AuthError, type AuthMode, type AuthState } from './merchant-auth-state';
import { MerchantAuthService } from './merchant-auth.service';

type Copy = ViewContext['strings']['merchantAuth'];
type FieldName = 'name' | 'email' | 'password';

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

/**
 * Merchant entry (`/alta/acceso`): one form that creates an account or opens an existing one.
 * A successful sign-up/sign-in keeps only the display hint on the device — the credential is the
 * API's HttpOnly cookie — and continues to the store form.
 *
 * Validation is done after submitting (never while typing), with `aria-invalid` on the field,
 * the message announced through one `role="status"` region, and focus moved to what needs fixing.
 * Email and password use the platform's autofill hints so a password manager does the work.
 */
export class MerchantAuthView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: MerchantAuthService | null = null;
  private state: AuthState = EMPTY_AUTH;
  private values: Record<FieldName, string> = { name: '', email: '', password: '' };
  private showPassword = false;
  private inputs: Partial<Record<FieldName, HTMLInputElement>> = {};

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('merchant-auth');
    this.service = new MerchantAuthService(context.services);
    // Already signed in: the account screen is not a place to linger.
    if (this.service.session()) {
      void context.navigate(PATHS.merchantOnboarding, { replace: true });
      return;
    }
    this.state = { ...EMPTY_AUTH, sessionEnded: context.query.get('motivo') === 'sesion' };
    this.render();
  }

  private setState(next: AuthState): void {
    this.state = next;
    if (this.isConnected) this.render();
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.merchantAuth;
    this.inputs = {};
    this.replaceChildren(this.band(copy), this.form(copy));
  }

  private band(copy: Copy): HTMLElement {
    const copyForMode = this.state.mode === 'sign-up' ? copy.signUp : copy.signIn;
    const band = el('header', 'at-band merchant-auth__band');
    const top = el('div', 'at-band__top');
    const wordmark = el('span', 'at-wordmark');
    wordmark.innerHTML = logoMarkSvg;
    wordmark.append(this.context?.strings.app.name ?? '');
    top.append(wordmark);
    band.append(top);

    const body = el('div', 'at-band__body');
    const heading = el('h1', 'at-display', copyForMode.heading);
    heading.tabIndex = -1;
    body.append(heading, el('p', 'at-band__lede', copyForMode.lede));
    band.append(body);
    return band;
  }

  private form(copy: Copy): HTMLElement {
    const signUp = this.state.mode === 'sign-up';
    const form = el('form', 'merchant-auth__content merchant-auth__form');
    form.noValidate = true;

    if (this.state.sessionEnded) {
      const notice = el('p', 'merchant-auth__notice', copy.sessionEnded);
      form.append(notice);
    }

    if (signUp) {
      const name = this.field(copy.fields.name, copy.fields.nameHint, {
        name: 'name',
        type: 'text',
        autocomplete: 'name',
        maxLength: 80,
        enterKeyHint: 'next',
      });
      this.inputs.name = name.input;
      form.append(name.field);
    }

    const email = this.field(copy.fields.email, copy.fields.emailHint, {
      name: 'email',
      type: 'email',
      autocomplete: signUp ? 'email' : 'username',
      inputmode: 'email',
      maxLength: 254,
      enterKeyHint: 'next',
      autocorrect: 'off',
      autocapitalize: 'none',
      spellcheck: false,
    });
    this.inputs.email = email.input;
    form.append(email.field);

    const password = this.field(copy.fields.password, signUp ? copy.fields.passwordHint : null, {
      name: 'password',
      type: this.showPassword ? 'text' : 'password',
      autocomplete: signUp ? 'new-password' : 'current-password',
      minLength: signUp ? 10 : 1,
      maxLength: 200,
      enterKeyHint: 'done',
    });
    this.inputs.password = password.input;
    const reveal = el(
      'button',
      'at-button at-button--ghost at-button--small merchant-auth__reveal',
      this.showPassword ? copy.fields.hidePassword : copy.fields.showPassword,
    );
    reveal.type = 'button';
    reveal.setAttribute('aria-pressed', String(this.showPassword));
    reveal.addEventListener('click', () => {
      this.showPassword = !this.showPassword;
      if (password.input) password.input.type = this.showPassword ? 'text' : 'password';
      reveal.textContent = this.showPassword ? copy.fields.hidePassword : copy.fields.showPassword;
      reveal.setAttribute('aria-pressed', String(this.showPassword));
    });
    password.field.append(reveal);
    form.append(password.field);

    const error = el('p', 'merchant-auth__error');
    error.id = 'merchant-auth-error';
    error.setAttribute('role', 'status');
    error.hidden = this.state.error === null;
    if (this.state.error !== null) error.textContent = this.errorText(copy, this.state.error);

    const submit = el(
      'button',
      'at-button at-button--primary at-button--block',
      this.state.submitting
        ? signUp
          ? copy.signUp.submitting
          : copy.signIn.submitting
        : signUp
          ? copy.signUp.submit
          : copy.signIn.submit,
    );
    submit.type = 'submit';
    submit.disabled = this.state.submitting;
    if (this.state.submitting) submit.setAttribute('aria-busy', 'true');

    const other = el(
      'button',
      'at-button at-button--ghost at-button--block merchant-auth__switch',
      signUp ? copy.switchToSignIn : copy.switchToSignUp,
    );
    other.type = 'button';
    other.addEventListener('click', () => this.switchMode(signUp ? 'sign-in' : 'sign-up'));

    form.append(error, submit, other);
    this.applyError();
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submit();
    });
    return form;
  }

  private field(
    label: string,
    hint: string | null,
    options: {
      readonly name: FieldName;
      readonly type: 'text' | 'email' | 'password';
      readonly autocomplete: AutoFill;
      readonly inputmode?: 'email';
      readonly minLength?: number;
      readonly maxLength: number;
      readonly enterKeyHint: 'next' | 'done';
      readonly autocorrect?: 'off';
      readonly autocapitalize?: 'none';
      readonly spellcheck?: boolean;
    },
  ): { field: HTMLElement; input: HTMLInputElement } {
    const field = el('div', 'merchant-auth__field');
    const id = `merchant-auth-${options.name}`;
    const labelNode = el('label', 'merchant-auth__label', label);
    labelNode.htmlFor = id;

    const input = el('input', 'merchant-auth__input');
    input.id = id;
    input.name = options.name;
    input.type = options.type;
    input.autocomplete = options.autocomplete;
    input.maxLength = options.maxLength;
    input.enterKeyHint = options.enterKeyHint;
    if (options.inputmode !== undefined) input.inputMode = options.inputmode;
    if (options.minLength !== undefined) input.minLength = options.minLength;
    if (options.autocorrect !== undefined) input.setAttribute('autocorrect', options.autocorrect);
    if (options.autocapitalize !== undefined) {
      input.setAttribute('autocapitalize', options.autocapitalize);
    }
    if (options.spellcheck !== undefined) input.spellcheck = options.spellcheck;
    input.value = this.values[options.name];
    input.addEventListener('input', () => {
      this.values[options.name] = input.value;
    });

    const describedBy: string[] = [];
    if (hint !== null) {
      const hintNode = el('p', 'merchant-auth__hint', hint);
      hintNode.id = `${id}-hint`;
      describedBy.push(hintNode.id);
      field.append(labelNode, hintNode, input);
    } else {
      field.append(labelNode, input);
    }
    if (describedBy.length > 0) input.setAttribute('aria-describedby', describedBy.join(' '));
    return { field, input };
  }

  /** Marks the field(s) the API or the local check pointed at, and wires the message to them. */
  private applyError(): void {
    const error = this.state.error;
    if (error === null) return;
    const marked: FieldName[] =
      error === 'name'
        ? ['name']
        : error === 'emailTaken'
          ? ['email']
          : error === 'email'
            ? ['email']
            : error === 'password' || error === 'newPassword'
              ? ['password']
              : error === 'invalidCredentials'
                ? ['email', 'password']
                : [];
    for (const name of marked) {
      const input = this.inputs[name];
      if (!input) continue;
      input.setAttribute('aria-invalid', 'true');
      const describedBy = input.getAttribute('aria-describedby');
      input.setAttribute(
        'aria-describedby',
        describedBy ? `${describedBy} merchant-auth-error` : 'merchant-auth-error',
      );
    }
  }

  private async submit(): Promise<void> {
    const service = this.service;
    if (!service || this.state.submitting) return;
    // Read the DOM once: autofill does not always fire `input`, and the re-render uses these.
    this.syncValues();
    this.setState({ ...this.state, submitting: true, error: null });

    const result =
      this.state.mode === 'sign-up'
        ? await service.signUp(this.values.name, this.values.email, this.values.password)
        : await service.signIn(this.values.email, this.values.password);
    if (!this.isConnected) return;

    if (!result.ok) {
      this.setState({ ...this.state, submitting: false, error: result.error });
      this.announceError();
      return;
    }
    await this.context?.navigate(PATHS.merchantOnboarding, { replace: true });
  }

  /** Reads every field that exists in the current mode into the values that survive re-renders. */
  private syncValues(): void {
    for (const name of ['name', 'email', 'password'] as const) {
      const input = this.inputs[name];
      if (input) this.values[name] = input.value;
    }
  }

  private switchMode(mode: AuthMode): void {
    // A password typed for one mode never carries over to the other.
    this.values.password = '';
    this.showPassword = false;
    this.setState({ ...EMPTY_AUTH, mode, sessionEnded: this.state.sessionEnded });
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }

  /** Moves focus to what needs fixing, so the error is announced with the field. */
  private announceError(): void {
    const field = this.firstMarkedField();
    if (field) {
      field.focus();
      return;
    }
    const message = this.querySelector<HTMLElement>('.merchant-auth__error');
    if (message) {
      message.tabIndex = -1;
      message.focus({ preventScroll: true });
    }
  }

  private firstMarkedField(): HTMLInputElement | null {
    for (const name of ['name', 'email', 'password'] as const) {
      const input = this.inputs[name];
      if (input?.getAttribute('aria-invalid') === 'true') return input;
    }
    return null;
  }

  private errorText(copy: Copy, error: AuthError): string {
    return copy.errors[error];
  }
}
