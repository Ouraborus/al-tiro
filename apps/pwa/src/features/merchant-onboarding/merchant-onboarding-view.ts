import type { FeatureView, ViewContext } from '../../app/feature';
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
 * Merchant onboarding (`/alta`): a store owner registers, gets an entry QR and can be shopped from
 * immediately. Payments are simulated until the merchant connects their own pey account, which
 * the screen says out loud.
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

    if (state.error === 'name') name.input.setAttribute('aria-invalid', 'true');

    form.append(name.field, branch.field, error, submit);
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
      this.setState({ kind: 'form', submitting: false, error: result.error });
      this.announceError();
      return;
    }

    this.setState({
      kind: 'done',
      store: {
        name: result.store.name,
        branch: result.store.branch,
        entryCode: result.store.entryCode,
        entryPath: result.store.entryPath,
        copiedProducts: result.store.copiedProducts,
      },
    });
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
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
    const content = el('div', 'onboarding__content onboarding__done');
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

    const open = el('a', 'at-button at-button--primary at-button--block', copy.done.open);
    open.href = store.entryPath;

    const print = el('button', 'at-button at-button--secondary at-button--block', copy.done.print);
    print.type = 'button';
    print.append(icon('receipt'));
    print.addEventListener('click', () => window.print());

    const again = el('button', 'at-button at-button--ghost at-button--block', copy.done.again);
    again.type = 'button';
    again.addEventListener('click', () => {
      this.setState(EMPTY_FORM);
      this.nameInput?.focus();
    });

    content.append(card, el('p', 'onboarding__note', copy.done.demoNote), open, print, again);
    return content;
  }
}
