import { createMenuTrigger } from '../../app/app-menu';
import {
  DEMO_ACCOUNTS,
  DEMO_ACCOUNTS_OPEN_BY_DEFAULT,
  DEMO_ACCOUNTS_OPEN_QUERY,
  DEMO_ACCOUNTS_OPEN_VALUE,
  DEMO_PASSWORD,
} from '../../app/demo-accounts';
import {
  presentError,
  renderErrorState,
  type AppError,
  type ErrorCopy,
  type ErrorIcon,
} from '../../app/errors';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { roleHome } from '../../app/roles';
import type { MerchantSession } from '../../services/merchant-session';
import type { GoogleSignIn, GoogleSignInFailure } from '../../services/google-sign-in';
import {
  createBand,
  createField,
  DEMO_ACCOUNT_PICK,
  DEMO_ACCOUNTS_TOGGLE,
  el,
  type DemoAccountPickDetail,
  type AtDemoAccounts,
  type DemoAccountsToggleDetail,
  type FieldParts,
} from '../../ui';
import {
  EMPTY_AUTH,
  googleEmailHint,
  type AuthError,
  type AuthMode,
  type AuthState,
  type GoogleAuthError,
  type SignupRole,
} from './merchant-auth-state';
import { MerchantAuthService } from './merchant-auth.service';

type Copy = ViewContext['strings']['access'];
type FieldName = 'name' | 'email' | 'password';

/**
 * The one login (`/entrar`). Every role signs in here with the same email and password; creating
 * an account also chooses `buyer` or `seller` (reviewers and admins are provisioned). After a
 * successful sign-in the view sends the account to its role's home, or back to the screen that
 * asked for the login when a buyer scanned a store QR (ADR-0020).
 *
 * "Continuar con Google" stays above the form when the build has a client id (#117, ADR-0012).
 * A successful sign-up/sign-in keeps only the display hint on the device — the credential is the
 * API's HttpOnly cookie.
 *
 * Validation is done after submitting (never while typing), with `aria-invalid` on the field,
 * the message announced through one `role="status"` region, and focus moved to what needs fixing.
 * Email and password use the platform's autofill hints so a password manager does the work.
 *
 * Google's official button is rendered by the provider into a container this view owns. The block
 * is built **once** and moved between renders: Google's iframe must not be re-created on every
 * form state change (duplicate buttons), and it is cleaned up when the view disconnects.
 */
export class MerchantAuthView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: MerchantAuthService | null = null;
  private google: GoogleSignIn | null = null;
  private state: AuthState = EMPTY_AUTH;
  private values: Record<FieldName, string> = { name: '', email: '', password: '' };
  private showPassword = false;
  private inputs: Partial<Record<FieldName, HTMLInputElement>> = {};
  /** The Google block, kept between renders so the provider's iframe is mounted exactly once. */
  private googleBox: HTMLElement | null = null;
  private googleSlot: HTMLElement | null = null;
  private googleMessage: HTMLElement | null = null;
  private googleCleanup: (() => void) | null = null;
  private googleMounted = false;
  /** The floating demo accounts card, kept between renders and removed with the view (#383). */
  private demoAccountsElement: AtDemoAccounts | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('merchant-auth', 'at-screen');
    this.service = new MerchantAuthService(context.services);
    this.google = context.services.googleSignIn;
    // Already signed in: the account screen is not a place to linger. Not when the address says
    // the session expired (`motivo=sesion`): the hint can outlive the cookie, and auto-forwarding
    // it would bounce the visitor between this screen and a guarded one forever.
    const existing = this.service.session();
    if (existing && context.query.get('motivo') === null) {
      void this.continueTo(existing);
      return;
    }
    this.state = { ...EMPTY_AUTH, sessionEnded: context.query.get('motivo') === 'sesion' };
    this.render();
  }

  disconnectedCallback(): void {
    this.googleCleanup?.();
    this.googleCleanup = null;
    // A later reconnect rebuilds the block and mounts a fresh provider button.
    this.googleBox = null;
    this.googleSlot = null;
    this.googleMessage = null;
    this.googleMounted = false;
    this.google = null;
    this.demoAccountsElement?.remove();
    this.demoAccountsElement = null;
  }

  private setState(next: AuthState): void {
    this.state = next;
    if (this.isConnected) this.render();
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.access;
    this.inputs = {};
    this.replaceChildren(this.band(copy), this.main(copy));
    // After insertion: Google's button needs a laid-out container to measure its width.
    this.updateGoogleMessage(copy);
    this.mountGoogleOnce();
  }

  /**
   * The main column: the demo accounts card first, then the login card. On a phone (#399) the
   * accounts are in the page flow right after the heading and open by default, so a visitor sees
   * the four published accounts without a tap; the CSS places the login card above them again from
   * 48rem and takes the accounts out of the flow beside the card from 64rem.
   */
  private main(copy: Copy): HTMLElement {
    const main = el('div', 'merchant-auth__main');
    const accounts = this.demoAccounts();
    if (accounts) main.append(accounts);
    main.append(this.content(copy));
    return main;
  }

  private content(copy: Copy): HTMLElement {
    const content = el('div', 'merchant-auth__content');
    const google = this.googleSection(copy);
    if (google) content.append(google, el('p', 'merchant-auth__divider', copy.google.divider));
    const privacy = el('a', 'merchant-auth__privacy', copy.privacyLink);
    privacy.href = PATHS.privacy;
    content.append(this.form(copy), privacy);
    return content;
  }

  /**
   * The four published accounts for the judges (#383, #399). Built once and moved between renders,
   * so a collapse and a mode switch do not rebuild it. The session preference comes from the
   * composition root and the default is open at every width; the landing's "Probar la demo"
   * arrives with the open flag, which wins over a collapse the visitor made earlier.
   */
  private demoAccounts(): AtDemoAccounts | null {
    const context = this.context;
    if (!context) return null;
    if (this.demoAccountsElement) return this.demoAccountsElement;
    const copy = context.strings.demoAccounts;
    const element = document.createElement('at-demo-accounts') as AtDemoAccounts;
    element.setAttribute('title', copy.title);
    // A tap fills the sign-in form (#393): nothing to copy or type on the login.
    element.setAttribute('pick', '');
    element.setAttribute('lede', copy.pickLede);
    element.setAttribute('password', DEMO_PASSWORD);
    element.setAttribute('password-label', copy.passwordLabel);
    element.setAttribute('password-copy-label', copy.copyPassword(DEMO_PASSWORD));
    element.setAttribute('password-copied-label', copy.copiedPassword);
    element.setAttribute('email-copied-label', copy.copiedEmail);
    element.setAttribute('fallback-label', copy.fallback);
    element.setAttribute('chip-label', copy.chip);
    element.setAttribute('collapse-label', copy.collapse);
    element.setAttribute('expand-label', copy.expand);
    element.accounts = DEMO_ACCOUNTS.map((account) => {
      const roleLabel = copy.roles[account.role];
      return {
        roleLabel,
        email: account.email,
        copyLabel: copy.copyEmail(roleLabel, account.email),
        pickLabel: copy.pickEmail(roleLabel, account.email),
        pickedLabel: copy.picked(roleLabel),
      };
    });
    element.addEventListener(DEMO_ACCOUNT_PICK, (event) => {
      this.fillDemoAccount((event as CustomEvent<DemoAccountPickDetail>).detail.email, element);
    });
    // The landing's CTA promised the accounts on screen, so it wins over a remembered collapse.
    const requestedOpen = context.query.get(DEMO_ACCOUNTS_OPEN_QUERY) === DEMO_ACCOUNTS_OPEN_VALUE;
    const stored = context.services.demoAccountsPreference.isCollapsed();
    element.collapsed = requestedOpen ? false : (stored ?? !DEMO_ACCOUNTS_OPEN_BY_DEFAULT);
    element.addEventListener(DEMO_ACCOUNTS_TOGGLE, (event) => {
      context.services.demoAccountsPreference.setCollapsed(
        (event as CustomEvent<DemoAccountsToggleDetail>).detail.collapsed,
      );
    });
    this.demoAccountsElement = element;
    return element;
  }

  /**
   * Fills the sign-in form with a published demo account (#393): the visitor only taps "Entrar".
   * A sign-up form switches to sign-in first (these accounts exist). On a phone the card folds to
   * its chip so the form and its button are in view; the choice is remembered like a manual fold.
   */
  private fillDemoAccount(email: string, accounts: AtDemoAccounts): void {
    if (this.state.mode === 'sign-up') this.switchMode('sign-in');
    this.values.email = email;
    this.values.password = DEMO_PASSWORD;
    if (this.state.error !== null || this.state.failure !== null) {
      this.setState({ ...this.state, error: null, failure: null });
    }
    if (this.inputs.email) this.inputs.email.value = email;
    if (this.inputs.password) this.inputs.password.value = DEMO_PASSWORD;
    if (typeof matchMedia === 'function' && !matchMedia('(min-width: 48rem)').matches) accounts.collapse();
    this.querySelector<HTMLButtonElement>('form button[type="submit"]')?.focus({ preventScroll: false });
  }

  /** The Google block, or `null` when the build has no client id (the screen is exactly as before). */
  private googleSection(copy: Copy): HTMLElement | null {
    if (!this.google?.available) return null;
    if (this.googleBox) return this.googleBox;

    const box = el('section', 'merchant-auth__google');
    box.setAttribute('aria-label', copy.google.label);
    const slot = el('div', 'merchant-auth__google-slot');
    const message = el('p', 'merchant-auth__google-message');
    message.id = 'merchant-auth-google-message';
    message.setAttribute('role', 'status');
    box.append(slot, message);
    this.googleBox = box;
    this.googleSlot = slot;
    this.googleMessage = message;
    return box;
  }

  private updateGoogleMessage(copy: Copy): void {
    const message = this.googleMessage;
    if (!message) return;
    const error = this.state.googleError;
    const text = this.state.googlePending
      ? copy.google.connecting
      : error === null
        ? ''
        : copy.google.errors[error];
    message.textContent = text;
    message.hidden = text.length === 0;
    // A password account owns the verified email (#173): the note names the way out and offers
    // it, instead of leaving the merchant to guess which form to use.
    if (error === 'accountRequiresPassword') {
      const action = el(
        'button',
        'at-button at-button--ghost at-button--small merchant-auth__google-action',
        copy.google.usePassword,
      );
      action.type = 'button';
      action.addEventListener('click', () => this.usePasswordInstead());
      message.append(action);
    }
    // A closed Google window is not a failure: it is a neutral note, never red.
    message.className =
      error === 'cancelled'
        ? 'merchant-auth__google-message merchant-auth__notice'
        : 'merchant-auth__google-message merchant-auth__error';
    // The script failed: leave the explanation and let the password form take over.
    if (this.googleSlot) this.googleSlot.hidden = error === 'scriptUnavailable';
    this.googleBox?.setAttribute('aria-busy', String(this.state.googlePending));
  }

  private mountGoogleOnce(): void {
    if (this.googleMounted) return;
    const port = this.google;
    const slot = this.googleSlot;
    if (!port?.available || !slot) return;
    this.googleMounted = true;
    void this.mountGoogle(port, slot);
  }

  private async mountGoogle(port: GoogleSignIn, slot: HTMLElement): Promise<void> {
    const box = this.googleBox;
    const cleanup = await port.mount(
      slot,
      (credential) => {
        void this.signInWithGoogle(credential.idToken);
      },
      (failure) => this.googleFailed(failure),
    );
    // The view went away (or re-rendered into a different block) while the script loaded.
    if (!this.isConnected || this.googleBox !== box) {
      cleanup();
      return;
    }
    this.googleCleanup = cleanup;
  }

  private googleFailed(failure: GoogleSignInFailure): void {
    if (!this.isConnected) return;
    const error: GoogleAuthError = failure === 'cancelled' ? 'cancelled' : 'scriptUnavailable';
    // The message lives in the persistent `role="status"` region, so it is announced without
    // stealing focus from the password form the merchant may be typing into.
    this.setState({ ...this.state, googlePending: false, googleError: error });
  }

  private async signInWithGoogle(idToken: string): Promise<void> {
    const service = this.service;
    if (!service || this.state.googlePending) return;
    // What the merchant typed in the password form survives a Google detour.
    this.syncValues();
    this.setState({ ...this.state, googlePending: true, googleError: null });

    const result = await service.signInWithGoogle(idToken, this.googleRole());
    if (!this.isConnected) return;
    if (!result.ok) {
      // The address Google proved is the account that already exists: prefill it so the merchant
      // only has to type the password. The token is not trusted here, only read as a hint.
      if (result.error === 'accountRequiresPassword') {
        const email = googleEmailHint(idToken);
        if (email !== null) this.values.email = email;
      }
      this.setState({ ...this.state, googlePending: false, googleError: result.error });
      return;
    }
    await this.continueTo(result.session);
  }

  /**
   * The next step after `account-requires-password` (#173): move to the password form and focus
   * the field that is still missing. The email came from Google, so it is usually not it.
   */
  private usePasswordInstead(): void {
    if (this.state.mode === 'sign-up') this.switchMode('sign-in');
    this.inputs.password?.focus();
  }

  /**
   * The role this Google sign-in may create (#301): a shopper arriving from a store, or the
   * sign-up form's buyer choice, creates a buyer; everything else keeps the seller default. It
   * only decides a first-time account — the API never changes an existing one's role.
   */
  private googleRole(): SignupRole {
    const back = this.context?.query.get('volver') ?? null;
    const signupBuyer = this.state.mode === 'sign-up' && this.state.role === 'buyer';
    return isShopperReturnPath(back) || signupBuyer ? 'buyer' : 'seller';
  }

  /** Where a signed-in account goes next: its role home, or the buyer's original destination. */
  private async continueTo(session: MerchantSession): Promise<void> {
    const back = this.context?.query.get('volver') ?? null;
    const returnPath = session.merchant.role === 'buyer' && back !== null ? safeReturnPath(back) : null;
    await this.context?.navigate(returnPath ?? roleHome(session.merchant.role), { replace: true });
  }

  private band(copy: Copy): HTMLElement {
    const context = this.context;
    const copyForMode = this.state.mode === 'sign-up' ? copy.signUp : copy.signIn;
    return createBand({
      appName: context?.strings.app.name ?? '',
      className: 'merchant-auth__band',
      actions: context ? [createMenuTrigger(context.strings, context.openMenu)] : [],
      title: copyForMode.heading,
      lede: copyForMode.lede,
    });
  }

  private form(copy: Copy): HTMLElement {
    const signUp = this.state.mode === 'sign-up';
    const form = el('form', 'merchant-auth__form');
    form.noValidate = true;

    if (this.state.sessionEnded) {
      const notice = el('p', 'merchant-auth__notice', copy.sessionEnded);
      form.append(notice);
    }

    if (signUp) form.append(this.rolePicker(copy));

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

    form.append(error);
    // Account and transport failures are a section of their own (ADR-0015): the field keeps only
    // the local validation message, and the failure is announced with its next step and reference.
    if (this.state.failure !== null) form.append(this.failurePanel(this.state.failure));
    form.append(submit, other);
    this.applyError();
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submit();
    });
    return form;
  }

  /**
   * The sign-up role choice. Two native radios in a fieldset: one tap, no custom listbox to learn,
   * and a screen reader reads the group and each option with its consequence. Changing it does
   * not re-render, so the choice is not stolen while the form is being filled.
   */
  private rolePicker(copy: Copy): HTMLElement {
    const fieldset = el('fieldset', 'merchant-auth__roles');
    const legend = el('legend', 'merchant-auth__legend', copy.role.label);
    fieldset.append(legend);
    const options: readonly SignupRole[] = ['buyer', 'seller'];
    for (const role of options) {
      const label = el('label', 'merchant-auth__role');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'account-role';
      input.value = role;
      input.checked = this.state.role === role;
      input.className = 'merchant-auth__role-input';
      input.addEventListener('change', () => {
        if (input.checked) this.state = { ...this.state, role };
      });
      const text = el('span', 'merchant-auth__role-text');
      text.append(
        el('span', 'merchant-auth__role-title', copy.role[role]),
        el('span', 'merchant-auth__role-hint', role === 'buyer' ? copy.role.buyerHint : copy.role.sellerHint),
      );
      label.append(input, text);
      fieldset.append(label);
    }
    return fieldset;
  }

  /**
   * A field plus this screen's value persistence: what the merchant types survives a re-render,
   * and the ids keep the `merchant-auth-*` names the tests assert. Markup is `createField`'s.
   */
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
  ): FieldParts {
    const parts = createField({
      id: `merchant-auth-${options.name}`,
      name: options.name,
      type: options.type,
      label,
      hint: hint ?? undefined,
      value: this.values[options.name],
      autocomplete: options.autocomplete,
      inputMode: options.inputmode,
      minLength: options.minLength,
      maxLength: options.maxLength,
      enterKeyHint: options.enterKeyHint,
      autocorrect: options.autocorrect,
      autocapitalize: options.autocapitalize,
      spellcheck: options.spellcheck,
      className: 'merchant-auth__field',
    });
    parts.input.addEventListener('input', () => {
      this.values[options.name] = parts.input.value;
    });
    return parts;
  }

  /** Marks the field(s) a local check or the API pointed at, and wires the message to them. */
  private applyError(): void {
    const error = this.state.error;
    const failure = this.state.failure;
    const marked: FieldName[] =
      error === 'name'
        ? ['name']
        : error === 'email' || error === 'password' || error === 'newPassword'
          ? error === 'email'
            ? ['email']
            : ['password']
          : failure?.code === 'invalid-credentials'
            ? ['email', 'password']
            : failure?.code === 'email-taken'
              ? ['email']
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

  /**
   * An account or transport failure, rendered by the shared error state. The copy is this
   * screen's; tone, icon, reference and the support block are the system's (ADR-0015).
   */
  private failurePanel(error: AppError): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const copy = strings.access;
    const byCode: Partial<Record<string, { copy: ErrorCopy; icon: ErrorIcon; support: boolean }>> = {
      'email-taken': { copy: copy.errors.emailTaken, icon: 'info', support: false },
      'invalid-credentials': { copy: copy.errors.invalidCredentials, icon: 'warning', support: false },
      'rate-limited': { copy: copy.errors.rateLimited, icon: 'clock', support: false },
      'network-unavailable': { copy: copy.errors.offline, icon: 'offline', support: true },
    };
    const view = byCode[error.code] ?? {
      copy: copy.errors.unavailable,
      icon: 'warning' as ErrorIcon,
      support: true,
    };
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.access : location.pathname,
      at: new Date(),
      online: this.context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy: view.copy,
      icon: view.icon,
    });
    const panel = renderErrorState(
      presentation,
      { onNavigate: (path) => void this.context?.navigate(path) },
      {
        headingLevel: 2,
        retryOnOnline: false,
        showSupport: view.support,
      },
    );
    panel.classList.add('merchant-auth__failure');
    return panel;
  }

  private async submit(): Promise<void> {
    const service = this.service;
    if (!service || this.state.submitting) return;
    // Read the DOM once: autofill does not always fire `input`, and the re-render uses these.
    this.syncValues();
    this.setState({ ...this.state, submitting: true, error: null, failure: null });

    const result =
      this.state.mode === 'sign-up'
        ? await service.signUp(this.values.name, this.values.email, this.values.password, this.state.role)
        : await service.signIn(this.values.email, this.values.password);
    if (!this.isConnected) return;

    if (!result.ok) {
      if (result.failure.kind === 'field') {
        this.setState({ ...this.state, submitting: false, error: result.failure.field, failure: null });
      } else {
        this.setState({ ...this.state, submitting: false, error: null, failure: result.failure.error });
      }
      this.announceError();
      return;
    }
    await this.continueTo(result.session);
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
    // Google is account-wide: its last note (e.g. the script did not load) survives a mode switch.
    this.setState({
      ...EMPTY_AUTH,
      mode,
      sessionEnded: this.state.sessionEnded,
      googleError: this.state.googleError,
    });
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }

  /** Moves focus to what needs fixing, so the error is announced with the field. */
  private announceError(): void {
    const field = this.firstMarkedField();
    if (field) {
      field.focus();
      return;
    }
    const failure = this.querySelector<HTMLElement>('.merchant-auth__failure .at-error__heading');
    if (failure) {
      failure.focus({ preventScroll: true });
      return;
    }
    const message = this.querySelector<HTMLElement>('#merchant-auth-error');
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

/**
 * The same-origin path a signed-in buyer may return to, normalised; `null` for anything else.
 *
 * Rejects absolute URLs, protocol-relative `//`, `/\`, control characters and the login itself.
 * The control-character check matters: the URL parser strips tabs and newlines, so a crafted
 * `volver="/\t//evil.example"` would resolve to `https://evil.example/` and turn the login into an
 * open redirect. The final origin comparison is the authority, not the string shape.
 */
/** The fixed shopper screens a buyer may be returned to after signing in (#301). */
const SHOPPER_RETURN_PATHS: ReadonlySet<string> = new Set([
  PATHS.home,
  PATHS.scanner,
  PATHS.cart,
  PATHS.checkout,
  PATHS.receipt,
]);

/**
 * Whether a login return address points at a shopper screen: the store door (`/s/<code>`) or one
 * of the fixed shopper addresses. Used to decide the role a first Google sign-in may create
 * (#301); the same `safeReturnPath` guards the redirect itself.
 */
function isShopperReturnPath(value: string | null): boolean {
  const path = value === null ? null : safeReturnPath(value);
  if (path === null) return false;
  const pathname = path.split(/[?#]/)[0] ?? path;
  return pathname.startsWith('/s/') || SHOPPER_RETURN_PATHS.has(pathname);
}

function safeReturnPath(value: string): string | null {
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  if (
    [...value].some((char) => {
      const code = char.charCodeAt(0);
      return code < 0x20 || code === 0x7f;
    })
  ) {
    return null;
  }
  try {
    const base = globalThis.location?.origin;
    if (base === undefined) return null;
    const url = new URL(value, base);
    if (url.origin !== base) return null;
    if (url.pathname === PATHS.access) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}
