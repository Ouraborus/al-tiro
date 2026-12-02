import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { logoMarkSvg, renderQrSvg } from '../../ui';
import { EMPTY_FORM, type FormState, type OnboardingState } from './merchant-onboarding-state';
import { OnboardingService } from './merchant-onboarding.service';

type Copy = ViewContext['strings']['merchantOnboarding'];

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
 * Merchant onboarding (`/alta`): a signed-in store owner registers a store, gets an entry QR and
 * can be shopped from immediately. Payments are simulated until step 2 connects the merchant's
 * own pey account, which the screen says out loud and offers as the next step.
 *
 * Without a merchant session the screen sends the merchant to `/alta/acceso`; with an expired one
 * it does the same after explaining why.
 */
export class MerchantOnboardingView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: OnboardingService | null = null;
  private state: OnboardingState = EMPTY_FORM;
  private nameInput: HTMLInputElement | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('onboarding');
    this.service = new OnboardingService(context.services);
    if (!this.service.session()) {
      // Stores belong to a merchant: sign-up/sign-in comes first, and the form is never shown
      // to someone the API would reject.
      void context.navigate(PATHS.merchantAuth, { replace: true });
      return;
    }
    this.render();
  }

  private setState(next: OnboardingState): void {
    this.state = next;
    if (!this.isConnected) return;
    this.render();
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.merchantOnboarding;
    this.replaceChildren(
      this.band(copy),
      this.state.kind === 'done' ? this.done(copy, this.state) : this.form(copy),
    );
  }

  private band(copy: Copy): HTMLElement {
    const band = el('header', 'at-band onboarding__band');
    const top = el('div', 'at-band__top');
    const wordmark = el('span', 'at-wordmark');
    wordmark.innerHTML = logoMarkSvg;
    wordmark.append(this.context?.strings.app.name ?? '');
    top.append(wordmark);

    const signOut = el('button', 'at-button at-button--ghost at-button--small', copy.signOut);
    signOut.type = 'button';
    signOut.addEventListener('click', () => this.signOut());
    top.append(signOut);
    band.append(top);

    const body = el('div', 'at-band__body');
    const h1 = el('h1', 'at-display', this.state.kind === 'done' ? copy.done.heading : copy.heading);
    h1.tabIndex = -1;
    body.append(h1);
    body.append(el('p', 'at-band__lede', this.state.kind === 'done' ? copy.done.body : copy.lede));
    band.append(body);
    return band;
  }

  private form(copy: Copy): HTMLElement {
    const state: FormState = this.state.kind === 'form' ? this.state : EMPTY_FORM;
    const form = el('form', 'onboarding__content onboarding__form');
    form.noValidate = true;

    const name = this.field(copy.name, copy.nameHint, {
      id: 'onboarding-name',
      name: 'name',
      autocomplete: 'organization',
      enterKeyHint: 'next',
      maxLength: 80,
    });
    this.nameInput = name.input;
    const branch = this.field(copy.branch, copy.branchHint, {
      id: 'onboarding-branch',
      name: 'branch',
      autocomplete: 'off',
      enterKeyHint: 'done',
      maxLength: 60,
    });

    const error = el('p', 'onboarding__error');
    error.setAttribute('role', 'status');
    error.hidden = state.error === null;
    if (state.error !== null) error.textContent = copy.errors[state.error];

    const submit = el(
      'button',
      'at-button at-button--primary at-button--block',
      state.submitting ? copy.submitting : copy.submit,
    );
    submit.type = 'submit';
    submit.disabled = state.submitting;
    if (state.submitting) submit.setAttribute('aria-busy', 'true');

    if (state.error === 'name') name.input.setAttribute('aria-invalid', 'true');

    form.append(name.field, branch.field, error, submit);

    // A returning merchant already has a store: keep its dashboard one tap away.
    if (this.service?.storeRecord()) {
      const metrics = el(
        'a',
        'at-button at-button--ghost at-button--block onboarding__metrics',
        copy.existingStore,
      );
      metrics.href = PATHS.merchantMetrics;
      form.append(metrics);
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submit(name.input.value, branch.input.value);
    });
    return form;
  }

  private field(
    label: string,
    hint: string,
    options: {
      readonly id: string;
      readonly name: string;
      readonly autocomplete: AutoFill;
      readonly enterKeyHint: 'next' | 'done';
      readonly maxLength: number;
    },
  ): { field: HTMLElement; input: HTMLInputElement } {
    const field = el('div', 'onboarding__field');
    const labelNode = el('label', 'onboarding__label', label);
    labelNode.htmlFor = options.id;

    const input = el('input', 'onboarding__input');
    input.id = options.id;
    input.name = options.name;
    input.type = 'text';
    input.maxLength = options.maxLength;
    input.autocomplete = options.autocomplete;
    input.enterKeyHint = options.enterKeyHint;
    input.setAttribute('aria-describedby', `${options.id}-hint`);

    const hintNode = el('p', 'onboarding__hint', hint);
    hintNode.id = `${options.id}-hint`;
    field.append(labelNode, input, hintNode);
    return { field, input };
  }

  private async submit(name: string, branch: string): Promise<void> {
    if (!this.service || this.state.kind !== 'form' || this.state.submitting) return;
    this.setState({ kind: 'form', submitting: true, error: null });

    const result = await this.service.create(name, branch);
    if (!result.ok) {
      if (result.error === 'session') {
        void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
        return;
      }
      this.setState({ kind: 'form', submitting: false, error: result.error });
      this.announceError();
      return;
    }

    this.setState({
      kind: 'done',
      store: {
        id: result.store.id,
        name: result.store.name,
        branch: result.store.branch,
        entryCode: result.store.entryCode,
        entryPath: result.store.entryPath,
        copiedProducts: result.store.copiedProducts,
      },
    });
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }

  private signOut(): void {
    this.service?.signOut();
    void this.context?.navigate(PATHS.merchantAuth, { replace: true });
  }

  private announceError(): void {
    const error = this.querySelector<HTMLElement>('.onboarding__error');
    if (error) {
      error.tabIndex = -1;
      error.focus({ preventScroll: true });
    } else {
      this.nameInput?.focus();
    }
  }

  private done(copy: Copy, state: Extract<OnboardingState, { kind: 'done' }>): HTMLElement {
    const content = el('div', 'onboarding__content onboarding__done onboarding__store');
    const { store } = state;
    const entryUrl = `${window.location.origin}${store.entryPath}`;

    const card = el('div', 'onboarding__qr-card');
    card.append(renderQrSvg(entryUrl, copy.done.body, 'at-qr onboarding__qr'));
    card.append(
      el('p', 'onboarding__store-name', store.branch ? `${store.name} · ${store.branch}` : store.name),
    );
    const code = el('p', 'onboarding__code');
    code.append(el('span', 'onboarding__code-label', copy.done.codeLabel));
    code.append(el('code', 'onboarding__code-value', store.entryCode));
    card.append(code);

    // Step 2 is the next thing a merchant does; opening the store is the alternative.
    const connect = el(
      'a',
      'at-button at-button--primary at-button--block onboarding__connect',
      copy.done.connect,
    );
    connect.href = PATHS.merchantPayments(store.id);
    const trail = el('span', 'at-button__trail');
    trail.append(icon('arrow-right'));
    connect.append(trail);
    const open = el('a', 'at-button at-button--secondary at-button--block onboarding__open', copy.done.open);
    open.href = store.entryPath;

    // The dashboard is only useful once the store exists: offer it from the done screen.
    const metrics = el(
      'a',
      'at-button at-button--ghost at-button--block onboarding__metrics',
      copy.done.metrics,
    );
    metrics.href = PATHS.merchantMetrics;

    const print = el(
      'button',
      'at-button at-button--ghost at-button--block onboarding__print',
      copy.done.print,
    );
    print.type = 'button';
    print.append(icon('receipt'));
    print.addEventListener('click', () => window.print());

    const again = el(
      'button',
      'at-button at-button--ghost at-button--block onboarding__again',
      copy.done.again,
    );
    again.type = 'button';
    again.addEventListener('click', () => {
      this.setState(EMPTY_FORM);
      this.nameInput?.focus();
    });

    content.append(
      card,
      el('p', 'onboarding__note', copy.done.demoNote),
      connect,
      open,
      metrics,
      print,
      again,
    );
    return content;
  }
}
