import { MIN_MERCHANT_PASSWORD_LENGTH } from '@al-tiro/contracts';
import type { CreateReviewerRequest, MerchantStaffReviewerDto, MerchantStoreDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import {
  copyToClipboard,
  presentError,
  renderErrorState,
  type AppError,
  type ErrorCopy,
} from '../../app/errors';
import { merchantDemoMode } from '../../app/demo-mode';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import {
  announce as announceIn,
  announcer,
  type AtBottomSheet,
  createBand,
  createField,
  el,
  icon,
  type FieldParts,
} from '../../ui';
import { assignedStoreIds, emailProblem, nameProblem, passwordProblem } from './merchant-staff-state';
import type { StaffState } from './merchant-staff-state';
import { StaffService } from './merchant-staff.service';

type Copy = ViewContext['strings']['merchantStaff'];

/** What a sheet needs to know the moment its primary action is pressed. */
type SheetKind = 'add' | 'edit' | 'remove';

let STAFF_VIEWS = 0;

/**
 * The seller's review staff (`/alta/equipo`, #338).
 *
 * The list is one row per reviewer with their stores and their exit checks in the audit window.
 * Three bottom sheets own the writes: add (name, email, temporary password, stores), change the
 * stores of one reviewer, and remove the reviewer behind a confirmation. The temporary password
 * is shown once in the create sheet and never rendered again: after creation the one-time notice
 * only offers the email for copying.
 *
 * The screen follows the merchant screens' patterns: the store list is re-read on every visit
 * (never cached), a rejected session clears the hint and sends the seller to the one login, and
 * failures are rendered by the shared error system (ADR-0015). List changes are announced in a
 * polite live region instead of moving focus, so a screen reader hears the result without losing
 * its place.
 */
export class MerchantStaffView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: StaffService | null = null;
  private state: StaffState = { kind: 'loading' };
  private stores: readonly MerchantStoreDto[] = [];
  /** The reviewer just created: the one-time credential notice, shown until dismissed. */
  private notice: MerchantStaffReviewerDto | null = null;
  private content: HTMLElement | null = null;
  private announcerNode: HTMLElement | null = null;
  /** Monotonic id so a slow response cannot overwrite a newer list read. */
  private request = 0;
  /** The loading paint's heading is focused by the router and replaced by the first data render. */
  private pendingHeadingFocus = true;
  private readonly instanceId = String(STAFF_VIEWS++);

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('merchant-staff', 'at-screen');
    this.service = new StaffService(context.services);
    if (!this.service.session()) {
      void context.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
      return;
    }
    this.content = el('div', 'merchant-staff__content');
    this.append(this.content);
    this.render();
    void this.start();
  }

  /** Reads the reviewers and the seller's stores together: both are needed before rendering. */
  private async start(): Promise<void> {
    const service = this.service;
    if (!service) return;
    const request = ++this.request;
    this.setState({ kind: 'loading' });

    const [reviewers, stores] = await Promise.all([service.list(), service.stores()]);
    if (!this.isConnected || request !== this.request) return;

    if (!reviewers.ok) {
      this.fail(reviewers);
      return;
    }
    if (!stores.ok) {
      this.fail(stores);
      return;
    }
    this.stores = stores.value;
    // The shell's demo-mode notice follows the store this screen lists, like every merchant screen.
    // HACKATHON(#31): remove after Hackatón México 2026
    this.context?.services.bus.emit('demo-mode', merchantDemoMode(this.stores));
    this.setState({ kind: 'ready', reviewers: reviewers.value });
  }

  private fail(
    result: { readonly error: 'session' } | { readonly error: 'failed'; readonly failure: AppError },
  ): void {
    if (result.error === 'session') {
      void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
      return;
    }
    this.setState({ kind: 'error', error: result.failure });
  }

  private setState(next: StaffState): void {
    this.state = next;
    if (!this.isConnected) return;
    this.render();
    // Focus the screen heading once the first read lands (#255), not on later re-renders.
    if (next.kind !== 'loading' && this.pendingHeadingFocus) {
      this.pendingHeadingFocus = false;
      this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    }
  }

  private render(): void {
    const context = this.context;
    if (!context || !this.content) return;
    const copy = context.strings.merchantStaff;
    const announcerNode = announcer('merchant-staff__announcer');
    this.announcerNode = announcerNode;
    this.content.replaceChildren(this.band(copy), this.main(copy), announcerNode);
  }

  /** Announces a list change politely; the live region is visually hidden and unfocusable. */
  private announce(text: string): void {
    if (this.announcerNode) announceIn(this.announcerNode, text);
  }

  private band(copy: Copy): HTMLElement {
    const context = this.context;
    const back = el('a', 'at-icon-button merchant-staff__back');
    back.href = PATHS.merchantOnboarding;
    back.setAttribute('aria-label', copy.back);
    back.append(icon('arrow-left'));
    const actions: HTMLElement[] = [back];
    if (context) actions.push(createMenuTrigger(context.strings, context.openMenu));
    return createBand({
      appName: context?.strings.app.name ?? '',
      className: 'merchant-staff__band',
      actions,
      title: copy.heading,
      lede: copy.lede,
    });
  }

  private main(copy: Copy): HTMLElement {
    // On desktop the list takes the main column and the one-time notice plus the add action sit
    // in the sticky aside; the source keeps the phone order (add before list) for the thumb zone.
    const wrapper = el('div', 'merchant-staff__main at-split');
    const panel = el('div', 'merchant-staff__panel at-split__aside merchant-staff__stack');
    const listPanel = el('div', 'merchant-staff__list-panel');
    if (this.notice !== null) panel.append(this.noticeCard(copy, this.notice));
    if (this.state.kind === 'loading') {
      listPanel.append(this.loadingBody(copy));
    } else if (this.state.kind === 'error') {
      listPanel.append(this.errorBody(copy, this.state.error));
    } else if (this.state.reviewers.length === 0) {
      listPanel.append(this.emptyBody(copy));
    } else {
      panel.append(this.addAction(copy));
      listPanel.append(this.listBody(copy, this.state.reviewers));
    }
    // No empty grid cell when the state has nothing to say in the aside.
    if (panel.childElementCount > 0) wrapper.append(panel);
    wrapper.append(listPanel);
    return wrapper;
  }

  /* ---------- The list ---------- */

  private addAction(copy: Copy): HTMLElement {
    const add = el('button', 'at-button at-button--primary at-button--block merchant-staff__add', copy.add);
    add.type = 'button';
    add.addEventListener('click', () => this.openAddSheet());
    return add;
  }

  private listBody(copy: Copy, reviewers: readonly MerchantStaffReviewerDto[]): HTMLElement {
    const list = el('ul', 'at-list at-surface merchant-staff__list');
    for (const reviewer of reviewers) list.append(this.row(copy, reviewer));
    return list;
  }

  private row(copy: Copy, reviewer: MerchantStaffReviewerDto): HTMLLIElement {
    const item = el('li', 'at-row merchant-staff__reviewer');

    const lead = el('span', 'at-row__lead');
    lead.append(icon('user'));

    const body = el('div', 'at-row__body');
    body.append(
      el('span', 'at-row__title merchant-staff__name', reviewer.name),
      el('span', 'at-row__meta merchant-staff__email', reviewer.email),
    );

    body.append(this.storeChips(copy, reviewer));
    body.append(el('span', 'at-row__meta merchant-staff__checks', copy.checks(reviewer.checksInWindow)));

    const actions = el('div', 'merchant-staff__actions');
    const edit = el(
      'button',
      'at-button at-button--secondary at-button--small merchant-staff__edit',
      copy.stores.edit,
    );
    edit.type = 'button';
    edit.setAttribute('aria-label', copy.stores.editLabel(reviewer.name));
    edit.addEventListener('click', () => this.openEditSheet(reviewer));

    const remove = el(
      'button',
      'at-button at-button--ghost at-button--small merchant-staff__remove',
      copy.remove.action,
    );
    remove.type = 'button';
    remove.setAttribute('aria-label', copy.remove.label(reviewer.name));
    remove.addEventListener('click', () => this.openRemoveSheet(reviewer));

    actions.append(edit, remove);
    body.append(actions);
    item.append(lead, body);
    return item;
  }

  private storeChips(copy: Copy, reviewer: MerchantStaffReviewerDto): HTMLElement {
    if (reviewer.stores.length === 0) {
      return el('span', 'merchant-staff__no-stores', copy.stores.none);
    }
    const chips = el('ul', 'merchant-staff__stores');
    chips.setAttribute('aria-label', copy.stores.label);
    for (const store of reviewer.stores) {
      const chip = el('li', 'merchant-staff__store');
      chip.append(icon('store'), store.name);
      chips.append(chip);
    }
    return chips;
  }

  /* ---------- Loading and failure ---------- */

  private loadingBody(copy: Copy): HTMLElement {
    const wrapper = el('div', 'merchant-staff__stack');
    const label = el('p', 'merchant-staff__loading', copy.loading);
    label.setAttribute('role', 'status');
    const skeleton = el('div', 'at-surface merchant-staff__skeleton');
    skeleton.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < 2; index += 1) {
      skeleton.append(el('span', 'at-skeleton merchant-staff__skeleton-line'));
    }
    wrapper.append(label, skeleton);
    return wrapper;
  }

  private errorBody(copy: Copy, error: AppError): HTMLElement {
    const context = this.context;
    if (!context) return el('div');
    const offline = error.kind === 'offline';
    const detail = (offline ? copy.errors.offline : copy.errors.unavailable) as ErrorCopy;
    const presentation = presentError(error, {
      strings: context.strings,
      route: typeof location === 'undefined' ? PATHS.merchantStaff : location.pathname,
      at: new Date(),
      online: context.services.connectivity.online,
      userAgent: navigator.userAgent,
      copy: detail,
      icon: offline ? 'offline' : 'warning',
      actions: [{ label: copy.retry, recovery: { kind: 'retry' }, primary: true }],
    });
    const panel = renderErrorState(
      presentation,
      { onRetry: () => void this.start() },
      { headingLevel: 2, retryOnOnline: offline, showSupport: !offline },
    );
    panel.classList.add('merchant-staff__error');
    return panel;
  }

  /* ---------- Empty state ---------- */

  private emptyBody(copy: Copy): HTMLElement {
    const wrapper = el('div', 'at-empty merchant-staff__stack merchant-staff__empty');
    const badge = el('span', 'at-empty__icon');
    badge.append(icon('user'));
    const heading = el('h2', 'merchant-staff__section-title', copy.empty.heading);
    heading.tabIndex = -1;
    const add = el('button', 'at-button at-button--primary at-button--block merchant-staff__add', copy.add);
    add.type = 'button';
    add.addEventListener('click', () => this.openAddSheet());
    wrapper.append(badge, heading, el('p', 'at-empty__body', copy.empty.body), add);
    return wrapper;
  }

  /* ---------- One-time credential notice ---------- */

  private noticeCard(copy: Copy, reviewer: MerchantStaffReviewerDto): HTMLElement {
    const card = el('section', 'at-surface merchant-staff__notice');
    const headingId = `merchant-staff-notice-${this.instanceId}`;
    card.setAttribute('aria-labelledby', headingId);
    const heading = el('h2', 'merchant-staff__section-title', copy.notice.heading);
    heading.id = headingId;
    heading.tabIndex = -1;

    const row = el('div', 'merchant-staff__notice-row');
    row.append(el('span', 'merchant-staff__notice-email', reviewer.email));
    const copyButton = el('button', 'at-button at-button--secondary at-button--small', copy.notice.copyEmail);
    copyButton.type = 'button';
    copyButton.addEventListener('click', () => void this.copyEmail(reviewer.email));
    row.append(copyButton);

    const dismiss = el('button', 'at-button at-button--ghost at-button--small', copy.notice.dismiss);
    dismiss.type = 'button';
    dismiss.addEventListener('click', () => {
      this.notice = null;
      this.render();
    });

    card.append(heading, el('p', 'merchant-staff__section-body', copy.notice.body), row, dismiss);
    return card;
  }

  private async copyEmail(email: string): Promise<void> {
    const copy = this.context?.strings.merchantStaff;
    if (!copy) return;
    const copied = await copyToClipboard(email);
    this.announce(copied ? copy.notice.copied : copy.notice.copyFailed);
  }

  /* ---------- The sheets ---------- */

  private openSheet(
    kind: SheetKind,
    title: string,
  ): {
    readonly dialog: HTMLDialogElement;
    readonly body: HTMLElement;
    readonly close: () => void;
  } {
    const sheet = document.createElement('at-bottom-sheet') as AtBottomSheet;
    const dialog = document.createElement('dialog');
    dialog.className = 'merchant-staff__sheet';
    dialog.dataset['sheet'] = kind;
    const titleId = `merchant-staff-${kind}-${this.instanceId}-title`;
    dialog.setAttribute('aria-labelledby', titleId);
    const heading = el('h2', 'merchant-staff__sheet-title', title);
    heading.id = titleId;
    const body = el('div', 'merchant-staff__sheet-body');
    dialog.append(heading, body);
    sheet.append(dialog);
    const close = (): void => {
      sheet.close();
      sheet.remove();
    };
    // Esc, the back gesture and a backdrop tap all close the native dialog: drop the sheet too.
    dialog.addEventListener('close', () => sheet.remove());
    this.append(sheet);
    sheet.show();
    return { dialog, body, close };
  }

  /** The store checkbox list both write sheets share; the create sheet preselects one store. */
  private storeChoices(selected: readonly string[], copy: Copy): HTMLElement {
    const fieldset = el('fieldset', 'merchant-staff__stores-field');
    fieldset.append(el('legend', 'merchant-staff__legend', copy.addSheet.stores));
    const hintId = `merchant-staff-stores-hint-${this.instanceId}`;
    const hint = el('p', 'merchant-staff__hint', copy.addSheet.storesHint);
    hint.id = hintId;
    fieldset.append(hint);
    fieldset.setAttribute('aria-describedby', hintId);

    this.stores.forEach((store, index) => {
      const label = el('label', 'merchant-staff__store-option');
      const input = el('input', 'merchant-staff__store-input');
      input.type = 'checkbox';
      input.name = 'storeIds';
      input.value = store.id;
      input.id = `merchant-staff-store-${this.instanceId}-${index}`;
      input.checked = selected.includes(store.id);
      label.htmlFor = input.id;
      label.append(input, el('span', 'merchant-staff__store-name', store.name));
      fieldset.append(label);
    });
    return fieldset;
  }

  private selectedFrom(dialog: HTMLDialogElement): readonly string[] {
    const checked = [...dialog.querySelectorAll<HTMLInputElement>('input[name="storeIds"]:checked')];
    return checked.map((input) => input.value);
  }

  /** A one-line error under the field; the screen writes the copy (ADR-0015). */
  private showFieldError(parts: FieldParts & { readonly error: HTMLElement }, text: string): void {
    parts.error.textContent = text;
    parts.input.setAttribute('aria-invalid', 'true');
  }

  private clearFieldError(parts: FieldParts & { readonly error: HTMLElement }): void {
    parts.error.textContent = '';
    parts.input.removeAttribute('aria-invalid');
  }

  private openAddSheet(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.merchantStaff;
    const { dialog, body, close } = this.openSheet('add', copy.addSheet.title);
    body.append(el('p', 'merchant-staff__sheet-lede', copy.addSheet.lede));

    const form = el('form', 'merchant-staff__form');
    form.noValidate = true;

    const name = createField({
      id: 'merchant-staff-name',
      name: 'name',
      type: 'text',
      label: copy.addSheet.name,
      autocomplete: 'name',
      maxLength: 80,
      enterKeyHint: 'next',
      error: true,
    });
    const email = createField({
      id: 'merchant-staff-email',
      name: 'email',
      type: 'email',
      label: copy.addSheet.email,
      autocomplete: 'email',
      inputMode: 'email',
      maxLength: 254,
      enterKeyHint: 'next',
      autocorrect: 'off',
      autocapitalize: 'none',
      spellcheck: false,
      error: true,
    });
    const password = createField({
      id: 'merchant-staff-password',
      name: 'password',
      type: 'password',
      label: copy.addSheet.password,
      hint: copy.addSheet.passwordHint,
      autocomplete: 'new-password',
      minLength: MIN_MERCHANT_PASSWORD_LENGTH,
      maxLength: 200,
      enterKeyHint: 'done',
      error: true,
    });
    let revealPassword = false;
    const reveal = el('button', 'at-button at-button--ghost at-button--small', copy.addSheet.showPassword);
    reveal.type = 'button';
    reveal.setAttribute('aria-pressed', 'false');
    reveal.addEventListener('click', () => {
      revealPassword = !revealPassword;
      password.input.type = revealPassword ? 'text' : 'password';
      reveal.textContent = revealPassword ? copy.addSheet.hidePassword : copy.addSheet.showPassword;
      reveal.setAttribute('aria-pressed', String(revealPassword));
    });
    password.field.append(reveal);

    const failure = el('p', 'merchant-staff__form-error');
    failure.setAttribute('role', 'status');
    failure.hidden = true;

    const submit = el('button', 'at-button at-button--primary at-button--block', copy.addSheet.submit);
    submit.type = 'submit';
    const cancel = el('button', 'at-button at-button--ghost at-button--block', copy.addSheet.cancel);
    cancel.type = 'button';
    cancel.addEventListener('click', close);

    form.append(
      name.field,
      email.field,
      password.field,
      this.storeChoices(this.stores.length === 1 ? this.stores.map((store) => store.id) : [], copy),
      failure,
      submit,
      cancel,
    );

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.clearFieldError(name);
      this.clearFieldError(email);
      this.clearFieldError(password);
      failure.hidden = true;
      failure.textContent = '';

      const values = {
        name: name.input.value.trim(),
        email: email.input.value.trim(),
        password: password.input.value,
      };
      const invalid = [
        { problem: nameProblem(values.name), parts: name, text: copy.errors.name },
        { problem: emailProblem(values.email), parts: email, text: copy.errors.email },
        {
          problem: passwordProblem(values.password),
          parts: password,
          text: copy.errors.password(MIN_MERCHANT_PASSWORD_LENGTH),
        },
      ].filter((candidate) => candidate.problem);
      if (invalid.length > 0) {
        for (const candidate of invalid) this.showFieldError(candidate.parts, candidate.text);
        invalid[0]?.parts.input.focus();
        return;
      }

      const input: CreateReviewerRequest = {
        name: values.name,
        email: values.email,
        temporaryPassword: values.password,
        storeIds: [...this.selectedFrom(dialog)],
      };
      submit.disabled = true;
      submit.setAttribute('aria-busy', 'true');
      submit.textContent = copy.addSheet.submitting;
      void this.createReviewer(input, { dialog, close, name, email, password, failure, submit, copy });
    });

    body.append(form);
    name.input.focus({ preventScroll: true });
  }

  private async createReviewer(
    input: CreateReviewerRequest,
    sheet: {
      readonly dialog: HTMLDialogElement;
      readonly close: () => void;
      readonly name: FieldParts & { readonly error: HTMLElement };
      readonly email: FieldParts & { readonly error: HTMLElement };
      readonly password: FieldParts & { readonly error: HTMLElement };
      readonly failure: HTMLElement;
      readonly submit: HTMLButtonElement;
      readonly copy: Copy;
    },
  ): Promise<void> {
    const service = this.service;
    if (!service) return;
    const result = await service.create(input);
    const { copy } = sheet;
    if (!result.ok) {
      if (result.error === 'session') {
        sheet.close();
        this.fail(result);
        return;
      }
      sheet.submit.disabled = false;
      sheet.submit.removeAttribute('aria-busy');
      sheet.submit.textContent = copy.addSheet.submit;
      if (result.failure.code === 'email-in-use') {
        this.showFieldError(sheet.email, copy.errors.emailInUse);
        sheet.email.input.focus({ preventScroll: true });
        return;
      }
      sheet.failure.hidden = false;
      sheet.failure.textContent =
        result.failure.kind === 'offline' ? copy.errors.offline.body : copy.errors.unavailable.body;
      return;
    }

    this.notice = result.value;
    this.applyChange(copy, result.value, 'created');
    sheet.close();
  }

  private openEditSheet(reviewer: MerchantStaffReviewerDto): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.merchantStaff;
    const { dialog, body, close } = this.openSheet('edit', copy.editSheet.title(reviewer.name));
    body.append(el('p', 'merchant-staff__sheet-lede', copy.editSheet.lede));

    const form = el('form', 'merchant-staff__form');
    form.noValidate = true;
    const failure = el('p', 'merchant-staff__form-error');
    failure.setAttribute('role', 'status');
    failure.hidden = true;

    const submit = el('button', 'at-button at-button--primary at-button--block', copy.editSheet.submit);
    submit.type = 'submit';
    const cancel = el('button', 'at-button at-button--ghost at-button--block', copy.editSheet.cancel);
    cancel.type = 'button';
    cancel.addEventListener('click', close);

    form.append(this.storeChoices(assignedStoreIds(this.stores, reviewer), copy), failure, submit, cancel);

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      failure.hidden = true;
      submit.disabled = true;
      submit.setAttribute('aria-busy', 'true');
      submit.textContent = copy.editSheet.submitting;
      void this.saveStores(reviewer, this.selectedFrom(dialog), { close, failure, submit, copy });
    });

    body.append(form);
    dialog.querySelector<HTMLInputElement>('input[name="storeIds"]')?.focus({ preventScroll: true });
  }

  private async saveStores(
    reviewer: MerchantStaffReviewerDto,
    storeIds: readonly string[],
    sheet: {
      readonly close: () => void;
      readonly failure: HTMLElement;
      readonly submit: HTMLButtonElement;
      readonly copy: Copy;
    },
  ): Promise<void> {
    const service = this.service;
    if (!service) return;
    const result = await service.assign(reviewer.id, storeIds);
    if (!result.ok) {
      if (result.error === 'session') {
        sheet.close();
        this.fail(result);
        return;
      }
      sheet.submit.disabled = false;
      sheet.submit.removeAttribute('aria-busy');
      sheet.submit.textContent = sheet.copy.editSheet.submit;
      sheet.failure.hidden = false;
      sheet.failure.textContent =
        result.failure.kind === 'offline'
          ? sheet.copy.errors.offline.body
          : sheet.copy.errors.unavailable.body;
      return;
    }
    this.applyChange(sheet.copy, result.value, 'stores');
    sheet.close();
  }

  private openRemoveSheet(reviewer: MerchantStaffReviewerDto): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.merchantStaff;
    const { body, close } = this.openSheet('remove', copy.remove.title(reviewer.name));
    body.append(el('p', 'merchant-staff__sheet-body', copy.remove.body));

    const failure = el('p', 'merchant-staff__form-error');
    failure.setAttribute('role', 'status');
    failure.hidden = true;

    const confirm = el(
      'button',
      'at-button at-button--danger at-button--block merchant-staff__confirm-remove',
      copy.remove.confirm,
    );
    confirm.type = 'button';
    confirm.dataset['action'] = 'confirm-remove';

    const cancel = el('button', 'at-button at-button--secondary at-button--block', copy.remove.cancel);
    cancel.type = 'button';
    cancel.addEventListener('click', close);

    confirm.addEventListener('click', () => {
      confirm.disabled = true;
      confirm.setAttribute('aria-busy', 'true');
      void this.removeReviewer(reviewer, { close, failure, confirm, copy });
    });

    body.append(failure, confirm, cancel);
    // The safe action takes focus: a destructive confirmation never lands on the destructive one.
    cancel.focus({ preventScroll: true });
  }

  private async removeReviewer(
    reviewer: MerchantStaffReviewerDto,
    sheet: {
      readonly close: () => void;
      readonly failure: HTMLElement;
      readonly confirm: HTMLButtonElement;
      readonly copy: Copy;
    },
  ): Promise<void> {
    const service = this.service;
    if (!service) return;
    const result = await service.remove(reviewer.id);
    if (!result.ok) {
      if (result.error === 'session') {
        sheet.close();
        this.fail(result);
        return;
      }
      sheet.confirm.disabled = false;
      sheet.confirm.removeAttribute('aria-busy');
      sheet.failure.hidden = false;
      sheet.failure.textContent =
        result.failure.kind === 'offline'
          ? sheet.copy.errors.offline.body
          : sheet.copy.errors.unavailable.body;
      return;
    }
    this.applyChange(sheet.copy, reviewer, 'removed');
    sheet.close();
  }

  /** Updates the list from the API's answer and announces the change politely. */
  private applyChange(
    copy: Copy,
    reviewer: MerchantStaffReviewerDto,
    change: 'created' | 'stores' | 'removed',
  ): void {
    if (this.state.kind === 'ready') {
      const reviewers =
        change === 'created'
          ? [...this.state.reviewers, reviewer]
          : change === 'stores'
            ? this.state.reviewers.map((current) => (current.id === reviewer.id ? reviewer : current))
            : this.state.reviewers.filter((current) => current.id !== reviewer.id);
      this.setState({ kind: 'ready', reviewers });
    } else {
      void this.start();
    }
    this.announce(
      change === 'created'
        ? copy.announce.created(reviewer.name)
        : change === 'stores'
          ? copy.announce.stores(reviewer.name)
          : copy.announce.removed(reviewer.name),
    );
  }
}
