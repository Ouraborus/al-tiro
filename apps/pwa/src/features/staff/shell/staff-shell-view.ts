import type { RecentDifferenceDto, StaffStoreRefDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../../app/app-menu';
import { presentError, renderErrorState, type AppError, type ErrorAction } from '../../../app/errors';
import type { FeatureView, ViewContext } from '../../../app/feature';
import { PATHS } from '../../../app/paths';
import type { SignedInState, StaffShellState } from './staff-shell-state';
import {
  formatCheckedAt,
  LOADING,
  RECENT_DIFFERENCES_LOADING,
  resolveSelectedStoreId,
} from './staff-shell-state';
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
 * The staff home (`/staff`) for a reviewer and for the seller who owns the stores (#339). The
 * account already signed in at `/entrar`; this screen turns that session into the stores it may
 * verify at, then shows the staff home, the store selector and the evidence. There is no PIN form
 * and no staff token: the account session is the only credential, and a rejected session sends
 * the device to the one login (ADR-0020).
 */
export class StaffShellView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: StaffShellService | null = null;
  private state: StaffShellState = LOADING;
  /** The differences section of the staff home, so its list can be repainted without a re-render. */
  private differencesSection: HTMLElement | null = null;
  /** The checks panel, so the numbers follow the chosen store (#339). */
  private checksSection: HTMLElement | null = null;
  /** The polite live region that announces a store change (#339). */
  private storeStatus: HTMLElement | null = null;
  /** The bottom sheet that shows the receipt behind a difference; created on first open. */
  private receiptSheetElement: AtBottomSheet | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('staff-shell', 'at-screen');
    this.service = new StaffShellService(context.services);
    const session = this.service.session();
    if (session) {
      this.openHome(session.stores);
      return;
    }
    // A reviewer or seller arrives with the account session (cookie) and no staff stores: ask the
    // API which stores the account verifies in, then continue as signed in.
    this.state = LOADING;
    this.render();
    void this.connectFromAccount();
  }

  /** The signed-in home for the stores the account may verify in (#339). */
  private openHome(stores: readonly StaffStoreRefDto[]): void {
    const accountId = this.service?.accountId() ?? null;
    const remembered = accountId === null ? null : (this.service?.selectedStoreId(accountId) ?? null);
    this.state = {
      kind: 'signed-in',
      stores,
      selectedStoreId: resolveSelectedStoreId(stores, remembered),
      recent: RECENT_DIFFERENCES_LOADING,
    };
    this.render();
    if (stores.length > 0) {
      // The evidence is a second read: the staff home opens immediately and the list fills in.
      void this.loadRecent();
    }
  }

  private async connectFromAccount(): Promise<void> {
    const service = this.service;
    const context = this.context;
    if (!service || !context) return;
    const ready = await service.provisionFromAccount();
    if (!this.isConnected) return;
    if (ready === 'session') {
      // The session expired or the account is no longer staff: the login is the only way in.
      // The local hint goes with it — an unverified hint would auto-forward the next visit back
      // here and bounce the account in a `/staff ↔ /entrar` loop.
      clearMerchantState(context.services);
      void context.navigate(`${PATHS.access}?motivo=sesion&volver=${encodeURIComponent(PATHS.staff)}`, {
        replace: true,
      });
      return;
    }
    if (ready !== 'ok') {
      // Offline or a server failure: the credential was not rejected, so the device stays signed
      // in and the screen offers a retry instead of looping through the login (#304).
      this.setState({ kind: 'failed', error: ready });
      return;
    }
    this.openHome(service.stores());
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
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
    this.checksSection = null;
    this.storeStatus = null;
    this.receiptSheetElement = null;
    this.replaceChildren(
      this.band(copy),
      this.state.kind === 'loading'
        ? this.loadingContent(copy)
        : this.state.kind === 'failed'
          ? this.failedContent(copy, this.state.error)
          : this.home(copy, this.state),
    );
    this.updateDocumentTitle(copy);
  }

  /**
   * Signing in and out swaps the screen in place, with no router navigation to update the tab
   * title, so a signed-in staff home kept the login title (#255). This path also covers a fresh
   * mount with a session already in `sessionStorage`.
   */
  private updateDocumentTitle(copy: Copy): void {
    const appName = this.context?.strings.app.name;
    if (!appName) return;
    document.title = `${copy.home.title} · ${appName}`;
  }

  /** The header greeting: the store name, the store count, or the neutral title without one. */
  private heading(copy: Copy, state: StaffShellState): string {
    if (state.kind !== 'signed-in') return state.kind === 'failed' ? copy.home.title : copy.loading;
    if (state.stores.length === 0) return copy.home.title;
    if (state.stores.length === 1) return copy.home.oneStore(state.stores[0]?.name ?? '');
    return copy.home.severalStores(state.stores.length);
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
      title: this.heading(copy, state),
      lede: copy.home.lede,
    });
  }

  /** The brief wait while the account's stores are read from the session. */
  private loadingContent(copy: Copy): HTMLElement {
    const content = el('div', 'staff-shell__content');
    content.setAttribute('aria-busy', 'true');
    const status = el('p', 'staff-shell__hint');
    status.setAttribute('role', 'status');
    status.textContent = copy.loading;
    content.append(status);
    return content;
  }

  /**
   * A failed store read that is not a rejected credential: the shared error state says what
   * happened and offers the retry, while the account session stays untouched (#304).
   */
  private failedContent(copy: Copy, error: AppError): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const offline = error.kind === 'offline';
    const actions: ErrorAction[] = [
      { label: copy.home.loadingError.retry, recovery: { kind: 'retry' }, primary: true },
    ];
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.staff : location.pathname,
      at: new Date(),
      online: this.context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy: copy.home.loadingError,
      icon: offline ? 'offline' : 'warning',
      tone: offline ? 'info' : 'warning',
      actions,
    });
    return renderErrorState(
      presentation,
      {
        onRetry: () => this.retryFromAccount(),
        onNavigate: (path) => void this.context?.navigate(path),
      },
      { headingLevel: 2, retryOnOnline: offline, showSupport: true },
    );
  }

  /** A new attempt at reading the account's stores, without reloading the screen. */
  private retryFromAccount(): void {
    if (this.state.kind !== 'failed') return;
    this.setState(LOADING);
    void this.connectFromAccount();
  }

  /**
   * Leaving the staff screens ends the account session too: one login means one sign-out. The
   * router guard would send the next visit to `/entrar` anyway; doing it here keeps the reason
   * visible and clears the staff hint in the same tap.
   */
  private signOut(): void {
    const services = this.context?.services;
    if (!services) return;
    // One login, one sign-out: the account session and every other shared-device trace go too
    // (staff stores and the remembered store choice, open visit, queued scans), and the next
    // visit starts at the login (#195).
    clearMerchantState(services);
    void services.merchantApi.signOut();
    void this.context?.navigate(PATHS.access, { replace: true });
  }

  private home(copy: Copy, state: SignedInState): HTMLElement {
    const content = el('div', 'staff-shell__content');
    if (state.stores.length === 0) {
      // Nothing to verify and nothing to scope: an honest empty state, no scanner and no lists.
      const empty = el('div', 'at-empty staff-shell__no-stores');
      const badge = el('span', 'at-empty__icon');
      badge.append(icon('store'));
      empty.append(
        badge,
        el('h2', '', copy.home.noStores.title),
        el('p', 'at-empty__body', copy.home.noStores.body),
      );
      const status = announcer('staff-shell__no-stores-status');
      content.append(empty, status);
      announce(status, copy.home.noStores.title);
      return content;
    }

    const action = el('a', 'staff-shell__action');
    action.href = PATHS.staffVerify;
    const text = el('span', 'staff-shell__action-text');
    text.append(el('span', 'staff-shell__action-title', copy.home.verify));
    text.append(el('span', 'staff-shell__action-hint', copy.home.verifyHint));
    action.append(icon('qr-code'), text);

    if (state.stores.length > 1) content.append(this.storePicker(copy, state));
    content.append(action);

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

    content.append(checks, differences);
    this.checksSection = checks;
    this.differencesSection = differences;
    const storeId = state.selectedStoreId;
    void this.loadSummary(storeId);
    this.paintRecent();
    return content;
  }

  /**
   * The store selector (#339): a native `<select>` with a visible label, shown when the account
   * serves several stores. It drives the lists only; the scanner reads the store from the receipt.
   */
  private storePicker(copy: Copy, state: SignedInState): HTMLElement {
    const picker = el('div', 'at-field staff-shell__store-picker');
    const label = el('label', 'at-field__label staff-shell__store-label', copy.home.store.label);
    label.htmlFor = 'staff-store-select';
    const select = el('select', 'at-input staff-shell__store-select');
    select.id = 'staff-store-select';
    select.name = 'store';
    for (const store of state.stores) {
      const option = el('option', '', store.name);
      option.value = store.id;
      select.append(option);
    }
    select.value = state.selectedStoreId ?? '';
    select.addEventListener('change', () => this.chooseStore(select.value));
    const status = announcer('staff-shell__store-status');
    this.storeStatus = status;
    picker.append(label, select, status);
    return picker;
  }

  /** Switches the store the lists read, remembers it for this account and announces it (#339). */
  private chooseStore(storeId: string): void {
    if (this.state.kind !== 'signed-in') return;
    const store = this.state.stores.find((candidate) => candidate.id === storeId);
    if (!store) return;
    const accountId = this.service?.accountId() ?? null;
    if (accountId !== null) this.service?.rememberStore(accountId, store.id);
    this.state = { ...this.state, selectedStoreId: store.id, recent: RECENT_DIFFERENCES_LOADING };
    if (this.checksSection) {
      this.checksSection.setAttribute('aria-busy', 'true');
      const line = this.checksSection.querySelector('.staff-shell__checks-line');
      if (line) line.textContent = '';
    }
    this.paintRecent();
    void this.loadRecent();
    void this.loadSummary(store.id);
    if (this.storeStatus)
      announce(this.storeStatus, this.context?.strings.staff.home.store.changed(store.name) ?? '');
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
    const storeId = this.state.selectedStoreId;
    const recent = await this.service.differences(storeId);
    if (!this.isConnected || this.state.kind !== 'signed-in') return;
    // The account changed store while this read was in flight: the answer is for the old store.
    if (this.state.selectedStoreId !== storeId) return;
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
    if (!context || this.state.kind !== 'signed-in') return;
    const copy = context.strings.staff.home.differences.receipt;
    const storeId = this.state.selectedStoreId;
    const sheet = this.receiptSheet(copy);
    const body = sheet.querySelector<HTMLElement>('.staff-shell__receipt-body');
    if (!body) return;

    const status = announcer('staff-shell__receipt-status');
    body.replaceChildren(el('p', 'staff-shell__receipt-note', copy.loading), status);
    sheet.show();
    announce(status, copy.loading);

    const receipt = await this.service?.receipt(receiptId, storeId);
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
      renderReceiptLines(receipt.lines, context.strings.staff.receiptLines, {
        subtotalCentavos: receipt.subtotalCentavos,
        discounts: receipt.discounts,
        totalCentavos: receipt.totalCentavos,
        copy: context.strings.pricing,
      }),
    );
    // A discounted receipt says "Pagado" in the summary; a normal one keeps its single total row.
    if (receipt.discounts.length === 0) {
      const total = el('p', 'staff-shell__receipt-total');
      total.append(
        el('span', 'staff-shell__receipt-total-label', copy.total),
        el('span', 'staff-shell__receipt-total-value', formatMoney(receipt.totalCentavos)),
      );
      content.append(total);
    }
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

  /** The chosen store's recent numbers: the panel that turns "trust me" into "here is what we found". */
  private async loadSummary(storeId: string | null): Promise<void> {
    const section = this.checksSection;
    if (!section || storeId === null) return;
    const summary = await this.service?.summary(storeId);
    if (!this.isConnected || this.state.kind !== 'signed-in') return;
    // The account changed store while this read was in flight: the numbers are for the old store.
    if (this.state.selectedStoreId !== storeId) return;
    const line = section.querySelector('.staff-shell__checks-line');
    if (line) {
      line.textContent =
        summary === null || summary === undefined
          ? (this.context?.strings.staff.home.checks.none ?? '')
          : summary.checks === 0
            ? (this.context?.strings.staff.home.checks.none ?? '')
            : (this.context?.strings.staff.home.checks.line(summary.checks, summary.mismatches) ?? '');
    }
    section.removeAttribute('aria-busy');
  }
}
