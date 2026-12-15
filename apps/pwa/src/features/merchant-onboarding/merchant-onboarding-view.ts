import type { MerchantStoreDto, StoreProfileDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import {
  apiError,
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
import { createBand, createField, renderQrSvg, el, icon } from '../../ui';
import {
  EMPTY_FORM,
  storeFromRecord,
  storeStatus,
  type FormState,
  type OnboardingState,
  type StoreStatus,
  type StoresState,
} from './merchant-onboarding-state';
import { OnboardingService } from './merchant-onboarding.service';

type Copy = ViewContext['strings']['merchantOnboarding'];

/** Badge tone per payment state: waiting is cempasúchil, broken is chile, live is brand. */
const STATUS_TONE: Readonly<Record<StoreStatus, string>> = {
  simulated: 'at-badge',
  demo: 'at-badge',
  waiting: 'at-badge at-badge--waiting',
  processing: 'at-badge at-badge--waiting at-badge--live',
  active: 'at-badge at-badge--brand',
  suspended: 'at-badge at-badge--danger',
  attention: 'at-badge at-badge--danger',
};

function link(className: string, label: string, href: string): HTMLAnchorElement {
  const node = el('a', className, label);
  node.href = href;
  return node;
}

/**
 * Merchant onboarding (`/alta`): a signed-in store owner sees the stores their account already
 * has, registers another one, gets its entry QR and can be shopped from immediately.
 *
 * The store list comes from the API on every visit, so a returning merchant signing in on a new
 * phone finds their stores without the device record. That record is only used when there is no
 * network, and the screen says so. Payments are simulated until step 2 connects the merchant's
 * own pey account.
 *
 * Without a merchant session the screen sends the merchant to `/alta/acceso`; with an expired one
 * it does the same after explaining why.
 */
export class MerchantOnboardingView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: OnboardingService | null = null;
  private state: OnboardingState = EMPTY_FORM;
  private stores: StoresState = { kind: 'loading' };
  private nameInput: HTMLInputElement | null = null;
  /** The stores container is updated on its own so an async list never wipes the form draft. */
  private storesSection: HTMLElement | null = null;
  private draft = { name: '', branch: '' };
  /** Polite live region for "saved" and "archived" (#385), outside the re-rendered sections. */
  private announcer: HTMLElement | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('onboarding', 'at-screen');
    this.service = new OnboardingService(context.services);
    if (!this.service.session()) {
      // Stores belong to a merchant: sign-up/sign-in comes first, and the form is never shown
      // to someone the API would reject.
      void context.navigate(PATHS.merchantAuth, { replace: true });
      return;
    }
    this.render();
    void this.loadStores();
  }

  private setState(next: OnboardingState): void {
    this.state = next;
    if (!this.isConnected) return;
    this.render();
  }

  /** Reads the merchant's stores. The create form stays usable while this runs. */
  private async loadStores(): Promise<void> {
    const service = this.service;
    if (!service) return;
    this.stores = { kind: 'loading' };
    this.renderStores();

    const result = await service.listStores();
    if (!this.isConnected) return;
    if (!result.ok) {
      if (result.error === 'session') {
        // The session the screen was built on is gone: do not leave a form the API would reject.
        this.replaceChildren();
        void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
        return;
      }
      this.stores =
        result.error === 'offline'
          ? { kind: 'offline', record: result.record }
          : { kind: 'error', error: result.failure };
      this.renderStores();
      if (result.error === 'offline' && result.record) this.reportDemoMode([result.record]);
      return;
    }
    this.stores = { kind: 'ready', stores: result.stores };
    this.renderStores();
    this.reportDemoMode(result.stores);
  }

  /**
   * Tells the shell whether these stores run in hackathon demo mode (#213).
   * HACKATHON(#31): remove after Hackatón México 2026
   */
  private reportDemoMode(stores: readonly { readonly livePaymentsAllowed: boolean }[]): void {
    if (stores.length > 0) this.context?.services.bus.emit('demo-mode', merchantDemoMode(stores));
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.merchantOnboarding;
    this.storesSection = null;

    if (this.state.kind === 'done') {
      const content = el('div', 'onboarding__content');
      content.append(this.done(copy, this.state));
      this.replaceChildren(this.band(copy), content);
      return;
    }

    const content = el('div', 'onboarding__content');
    const stores = el('section', 'onboarding__stores');
    stores.setAttribute('aria-labelledby', 'onboarding-stores-heading');
    this.storesSection = stores;
    content.append(stores, this.form(copy), this.mcpNotice(copy));
    const announcer = el('p', 'at-visually-hidden');
    announcer.setAttribute('role', 'status');
    this.announcer = announcer;
    this.replaceChildren(this.band(copy), content, announcer);
    this.renderStores();
  }

  /** Fills the stores section without touching the form the merchant may be typing in. */
  private renderStores(): void {
    const section = this.storesSection;
    const copy = this.context?.strings.merchantOnboarding;
    if (!section || !copy) return;
    const stores = this.stores;

    if (stores.kind === 'loading') {
      section.hidden = false;
      section.replaceChildren(this.storesHeading(copy), this.storesSkeleton(copy));
      return;
    }
    if (stores.kind === 'ready') {
      // No stores yet: the create form is the whole screen, as before.
      section.hidden = stores.stores.length === 0;
      if (stores.stores.length === 0) return;
      section.replaceChildren(this.storesHeading(copy), this.storeList(copy, stores.stores));
      return;
    }
    if (stores.kind === 'offline') {
      section.hidden = false;
      const children: HTMLElement[] = [this.storesHeading(copy)];
      // With no record the screen does not pretend a store exists: it explains the failure.
      children.push(
        stores.record ? this.storesNote(copy, copy.stores.offline) : this.storesPanel(copy, null),
      );
      // The device record is read-only: editing needs the API, so no edit or archive is offered.
      if (stores.record) children.push(this.storeList(copy, [storeFromRecord(stores.record)], false));
      section.replaceChildren(...children);
      return;
    }
    section.hidden = false;
    section.replaceChildren(this.storesHeading(copy), this.storesPanel(copy, stores.error));
  }

  private storesHeading(copy: Copy): HTMLElement {
    const heading = el('h2', 'onboarding__stores-heading', copy.stores.heading);
    heading.id = 'onboarding-stores-heading';
    return heading;
  }

  /** Loading reads as a card taking shape, not a spinner: no layout jump when it arrives. */
  private storesSkeleton(copy: Copy): HTMLElement {
    const wrapper = el('div', 'onboarding__stores-stack');
    const label = el('p', 'onboarding__stores-loading', copy.stores.loading);
    const card = el('div', 'at-surface onboarding__stores-skeleton');
    card.setAttribute('aria-hidden', 'true');
    card.append(
      el('span', 'at-skeleton onboarding__skeleton-line'),
      el('span', 'at-skeleton onboarding__skeleton-line onboarding__skeleton-line--short'),
    );
    wrapper.append(label, card);
    return wrapper;
  }

  private storesNote(copy: Copy, text: string): HTMLElement {
    const wrapper = el('div', 'onboarding__stores-stack');
    const note = el('p', 'onboarding__stores-error', text);
    note.setAttribute('role', 'status');
    const retry = el('button', 'at-button at-button--secondary onboarding__stores-retry', copy.stores.retry);
    retry.type = 'button';
    retry.addEventListener('click', () => void this.loadStores());
    wrapper.append(note, retry);
    return wrapper;
  }

  /** The stores list could not be read: a shared error state with retry (ADR-0015). */
  private storesPanel(copy: Copy, error: AppError | null): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const offline = error?.kind === 'offline';
    const detail = error === null || offline ? copy.stores.errors.offline : copy.stores.errors.unavailable;
    // No error object: the offline branch without a record still says the same thing.
    const appError: AppError = error ?? apiError('network-unavailable');
    const presentation = presentError(appError, {
      strings,
      route: typeof location === 'undefined' ? PATHS.merchantOnboarding : location.pathname,
      at: new Date(),
      online: this.context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy: detail as ErrorCopy,
      icon: (offline ? 'offline' : 'warning') as ErrorIcon,
      actions: [
        {
          label: copy.stores.retry,
          recovery: { kind: 'retry' },
          primary: true,
        },
      ],
    });
    return renderErrorState(
      presentation,
      { onRetry: () => void this.loadStores() },
      { headingLevel: 2, retryOnOnline: offline, showSupport: !offline },
    );
  }

  private storeList(copy: Copy, stores: readonly MerchantStoreDto[], manageable = true): HTMLElement {
    const list = el('ul', 'onboarding__store-list');
    for (const store of stores) list.append(this.storeRow(copy, store, manageable));
    return list;
  }

  private storeRow(copy: Copy, store: MerchantStoreDto, manageable: boolean): HTMLLIElement {
    const item = el('li', 'at-surface onboarding__store');
    const head = el('div', 'onboarding__store-head');
    head.append(el('h3', 'onboarding__store-name', store.name));
    const status = storeStatus(store);
    head.append(el('span', STATUS_TONE[status], copy.stores.status[status]));
    item.append(head);
    if (store.branch) item.append(el('p', 'onboarding__store-meta', copy.stores.branch(store.branch)));

    const actions = el('div', 'onboarding__store-actions');
    actions.append(
      link(
        'at-button at-button--secondary onboarding__store-action',
        store.connected ? copy.stores.reviewPayments : copy.stores.connectPayments,
        PATHS.merchantPayments(store.id),
      ),
      link(
        'at-button at-button--ghost onboarding__store-action',
        copy.stores.openEntry,
        PATHS.merchantEntry(store.id),
      ),
      link(
        'at-button at-button--ghost onboarding__store-action',
        copy.stores.metrics,
        PATHS.merchantMetricsFor(store.id),
      ),
    );
    item.append(actions);
    if (manageable) {
      // Rename and archive (#385): quieter than the store's daily actions, on their own row.
      const manage = el('div', 'onboarding__store-manage');
      const edit = el('button', 'at-button at-button--ghost onboarding__store-edit', copy.stores.edit);
      edit.type = 'button';
      edit.setAttribute('aria-label', copy.stores.editLabel(store.name));
      edit.addEventListener('click', () => this.openEditSheet(copy, store));
      const archive = el(
        'button',
        'at-button at-button--ghost onboarding__store-archive',
        copy.stores.archive,
      );
      archive.type = 'button';
      archive.setAttribute('aria-label', copy.stores.archiveLabel(store.name));
      archive.addEventListener('click', () => this.openArchiveSheet(copy, store));
      manage.append(edit, archive);
      item.append(manage);
    }
    return item;
  }

  /* ---------- Rename and archive sheets (#385) ---------- */

  private openSheet(kind: 'edit' | 'archive', storeId: string, title: string) {
    const sheet = document.createElement('at-bottom-sheet') as HTMLElement & { show(): void; close(): void };
    const dialog = document.createElement('dialog');
    dialog.className = 'onboarding__sheet';
    dialog.dataset['sheet'] = kind;
    const titleId = `onboarding-${kind}-${storeId}-title`;
    dialog.setAttribute('aria-labelledby', titleId);
    const heading = el('h2', 'onboarding__sheet-title', title);
    heading.id = titleId;
    const form = el('form', 'onboarding__sheet-form');
    form.noValidate = true;
    const failure = el('p', 'onboarding__sheet-error');
    failure.setAttribute('role', 'status');
    failure.hidden = true;
    dialog.append(heading, form);
    sheet.append(dialog);
    const close = (): void => {
      sheet.close();
      sheet.remove();
    };
    dialog.addEventListener('close', () => sheet.remove());
    this.append(sheet);
    sheet.show();
    return { dialog, form, failure, close };
  }

  private openEditSheet(copy: Copy, store: MerchantStoreDto): void {
    const strings = copy.stores.editSheet;
    const { form, failure, close } = this.openSheet('edit', store.id, strings.title);
    const name = createField({
      id: `onboarding-edit-${store.id}-name`,
      type: 'text',
      name: 'name',
      label: strings.name,
      hint: strings.hint,
      value: store.name,
      maxLength: 80,
      autocomplete: 'organization',
      error: true,
    });
    name.error.hidden = true;
    const branch = createField({
      id: `onboarding-edit-${store.id}-branch`,
      type: 'text',
      name: 'branch',
      label: strings.branch,
      value: store.branch ?? '',
      maxLength: 60,
      autocomplete: 'off',
    });
    const save = el('button', 'at-button at-button--primary at-button--block', strings.save);
    save.type = 'submit';
    const cancel = el('button', 'at-button at-button--secondary at-button--block', strings.cancel);
    cancel.type = 'button';
    cancel.addEventListener('click', close);

    const showNameError = (show: boolean): void => {
      name.error.textContent = show ? strings.nameError : '';
      name.error.hidden = !show;
      if (show) name.input.setAttribute('aria-invalid', 'true');
      else name.input.removeAttribute('aria-invalid');
    };

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = name.input.value.trim();
      if (value.length < 2 || value.length > 80) {
        showNameError(true);
        name.input.focus();
        return;
      }
      showNameError(false);
      failure.hidden = true;
      save.disabled = true;
      save.setAttribute('aria-busy', 'true');
      void (async () => {
        const outcome = await this.service?.rename(store.id, value, branch.input.value);
        if (outcome === 'ok') {
          close();
          await this.loadStores();
          this.announce(copy.stores.renamed(value));
          return;
        }
        if (outcome === 'session') {
          close();
          void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
          return;
        }
        save.disabled = false;
        save.removeAttribute('aria-busy');
        if (outcome === 'invalid') {
          showNameError(true);
          name.input.focus();
          return;
        }
        failure.hidden = false;
        failure.textContent = strings.failed;
      })();
    });

    form.append(name.field, branch.field, failure, save, cancel);
    name.input.focus({ preventScroll: true });
  }

  private openArchiveSheet(copy: Copy, store: MerchantStoreDto): void {
    const strings = copy.stores.archiveSheet;
    const { dialog, form, failure, close } = this.openSheet('archive', store.id, strings.title(store.name));
    dialog.insertBefore(el('p', 'onboarding__sheet-body', strings.body), form);
    const reason = createField({
      id: `onboarding-archive-${store.id}-reason`,
      type: 'text',
      name: 'reason',
      label: strings.reason,
      maxLength: 200,
      autocomplete: 'off',
    });
    const confirm = el('button', 'at-button at-button--danger at-button--block', strings.confirm);
    confirm.type = 'submit';
    const cancel = el('button', 'at-button at-button--secondary at-button--block', strings.cancel);
    cancel.type = 'button';
    cancel.addEventListener('click', close);

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      failure.hidden = true;
      confirm.disabled = true;
      confirm.setAttribute('aria-busy', 'true');
      void (async () => {
        const outcome = await this.service?.archive(store.id, reason.input.value);
        if (outcome === 'ok') {
          close();
          await this.loadStores();
          this.announce(copy.stores.archived(store.name));
          return;
        }
        if (outcome === 'session') {
          close();
          void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
          return;
        }
        confirm.disabled = false;
        confirm.removeAttribute('aria-busy');
        failure.hidden = false;
        failure.textContent = strings.failed;
      })();
    });

    form.append(reason.field, failure, confirm, cancel);
    // A destructive confirmation never lands on the destructive action.
    cancel.focus({ preventScroll: true });
  }

  private announce(text: string): void {
    if (this.announcer) this.announcer.textContent = text;
  }

  private band(copy: Copy): HTMLElement {
    const context = this.context;
    const signOut = el('button', 'at-button at-button--ghost at-button--small', copy.signOut);
    signOut.type = 'button';
    signOut.addEventListener('click', () => this.signOut());
    const actions: HTMLElement[] = [signOut];
    if (context) actions.push(createMenuTrigger(context.strings, context.openMenu));
    const done = this.state.kind === 'done';
    return createBand({
      appName: context?.strings.app.name ?? '',
      className: 'onboarding__band',
      actions,
      title: done ? copy.done.heading : copy.heading,
      lede: done ? copy.done.body : copy.lede,
    });
  }

  private form(copy: Copy): HTMLElement {
    const state: FormState = this.state.kind === 'form' ? this.state : EMPTY_FORM;
    const form = el('form', 'onboarding__form');
    form.noValidate = true;

    const name = createField({
      id: 'onboarding-name',
      name: 'name',
      type: 'text',
      label: copy.name,
      hint: copy.nameHint,
      value: this.draft.name,
      autocomplete: 'organization',
      enterKeyHint: 'next',
      maxLength: 80,
      className: 'onboarding__field',
    });
    this.nameInput = name.input;
    const branch = createField({
      id: 'onboarding-branch',
      name: 'branch',
      type: 'text',
      label: copy.branch,
      hint: copy.branchHint,
      value: this.draft.branch,
      autocomplete: 'off',
      enterKeyHint: 'done',
      maxLength: 60,
      className: 'onboarding__field',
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

    form.append(name.field, branch.field, error);
    // An account or transport failure is a section of its own (ADR-0015); the field keeps the
    // local name error only.
    if (state.failure !== null) form.append(this.failurePanel(state.failure));
    form.append(submit);

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submit(name.input.value, branch.input.value);
    });
    return form;
  }

  /**
   * Optional pointer to the public MCP page (#426): one quiet line and a real link, below the
   * primary action and outside the form, so it is never a required step or part of the submit.
   */
  private mcpNotice(copy: Copy): HTMLElement {
    const notice = el('div', 'onboarding__mcp');
    notice.append(
      el('p', 'onboarding__mcp-text', copy.mcp.text),
      link('onboarding__mcp-link', copy.mcp.link, PATHS.mcp),
    );
    return notice;
  }

  /** A create failure the shared error state renders; the copy is this screen's (ADR-0015). */
  private failurePanel(error: AppError): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const copy = strings.merchantOnboarding;
    const offline = error.kind === 'offline';
    const detail = offline ? copy.errors.offline : copy.errors.unavailable;
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.merchantOnboarding : location.pathname,
      at: new Date(),
      online: this.context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy: detail as ErrorCopy,
      icon: (offline ? 'offline' : 'warning') as ErrorIcon,
      actions: [] as readonly ErrorAction[],
    });
    const panel = renderErrorState(
      presentation,
      { onNavigate: (path) => void this.context?.navigate(path) },
      { headingLevel: 2, retryOnOnline: false, showSupport: true },
    );
    panel.classList.add('onboarding__failure');
    return panel;
  }

  private async submit(name: string, branch: string): Promise<void> {
    if (!this.service || this.state.kind !== 'form' || this.state.submitting) return;
    this.draft = { name, branch };
    this.setState({ kind: 'form', submitting: true, error: null, failure: null });

    const result = await this.service.create(name, branch);
    if (!result.ok) {
      if ('error' in result) {
        // The only failure that carries `error` instead of `failure` is the lost session.
        void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
        return;
      }
      if (result.failure.kind === 'field') {
        this.setState({ kind: 'form', submitting: false, error: result.failure.field, failure: null });
      } else {
        this.setState({ kind: 'form', submitting: false, error: null, failure: result.failure.error });
      }
      this.announceError();
      return;
    }

    this.draft = { name: '', branch: '' };
    this.rememberCreated(result.store);
    this.setState({
      kind: 'done',
      store: {
        id: result.store.id,
        name: result.store.name,
        branch: result.store.branch,
        entryCode: result.store.entryCode,
        entryPath: result.store.entryPath,
        copiedProducts: result.store.copiedProducts,
        livePaymentsAllowed: result.store.livePaymentsAllowed,
      },
    });
    this.reportDemoMode([result.store]);
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }

  /** Adds the just-created store to the rows so "dar de alta otra" shows it immediately. */
  private rememberCreated(store: StoreProfileDto): void {
    if (this.stores.kind === 'ready') {
      if (this.stores.stores.some((existing) => existing.id === store.id)) return;
      this.stores = { kind: 'ready', stores: [...this.stores.stores, storeFromRecord(store)] };
    } else if (this.stores.kind === 'offline') {
      this.stores = { kind: 'offline', record: store };
    }
  }

  private signOut(): void {
    // Local state is forgotten synchronously; the API call revokes the cookie session best-effort.
    void this.service?.signOut();
    void this.context?.navigate(PATHS.merchantAuth, { replace: true });
  }

  private announceError(): void {
    const failure = this.querySelector<HTMLElement>(
      '.onboarding__form .at-error__heading, at-error-state .at-error__heading',
    );
    if (failure) {
      failure.focus({ preventScroll: true });
      return;
    }
    const error = this.querySelector<HTMLElement>('.onboarding__error');
    if (error) {
      error.tabIndex = -1;
      error.focus({ preventScroll: true });
    } else {
      this.nameInput?.focus();
    }
  }

  private done(copy: Copy, state: Extract<OnboardingState, { kind: 'done' }>): HTMLElement {
    const content = el('div', 'onboarding__done');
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
    open.href = PATHS.merchantEntry(store.id);

    // The dashboard is only useful once the store exists: offer it from the done screen.
    const metrics = el(
      'a',
      'at-button at-button--ghost at-button--block onboarding__metrics',
      copy.done.metrics,
    );
    metrics.href = PATHS.merchantMetricsFor(store.id);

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
      // HACKATHON(#31): remove after Hackatón México 2026 (keep `demoNote` only).
      el('p', 'onboarding__note', store.livePaymentsAllowed ? copy.done.demoNote : copy.done.hackathonNote),
      connect,
      open,
      metrics,
      print,
      again,
    );
    return content;
  }
}
