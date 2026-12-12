import type { ReceiptDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import {
  appError,
  presentError,
  renderErrorState,
  unexpectedError,
  type AppError,
  type ErrorAction,
  type ErrorCopy,
  type ErrorIcon,
} from '../../app/errors';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import {
  createBand,
  createEmptyState,
  createPriceSummary,
  formatMoney,
  renderQrSvg,
  el,
  icon,
} from '../../ui';
import { formatClock, formatTime, formatWeight, nextQrDelay, type ExitPassState } from './exit-pass-state';
import { ScreenWakeLock } from './exit-pass-wake-lock';
import { ExitPassService } from './exit-pass.service';

type Copy = ViewContext['strings']['exitPass'];

/** Retry a failed QR read this soon (the previous code is still valid for a while). */
const QR_RETRY_MS = 3_000;

/**
 * Screen 5 — digital receipt (`/comprobante`). Staff scan its QR at the exit. The code is signed by
 * the server and replaced every 15 s, and the card is visibly alive (moving ring, ticking clock,
 * refresh bar), so a screenshot is easy to spot and quickly useless. The screen stays on while
 * it is shown.
 */
export class ExitPassView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: ExitPassService | null = null;
  private readonly wakeLock = new ScreenWakeLock();
  private qrTimer: ReturnType<typeof setTimeout> | undefined;
  private clockTimer: ReturnType<typeof setInterval> | undefined;
  /** Fires at the receipt's exit window so a phone left on the pass never shows a live QR. */
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;
  /** The receipt on screen, ready to render the expired state without another round trip. */
  private receipt: ReceiptDto | null = null;
  private cleanups: (() => void)[] = [];
  private qrSlot: HTMLElement | null = null;
  private progress: HTMLElement | null = null;
  private offlineNote: HTMLElement | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('exit-pass', 'at-screen');
    this.service = new ExitPassService(context.services);
    this.render({ kind: 'loading' });

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        this.wakeLock.forget();
        // Re-read the receipt, not just the QR: the phone may have slept through the whole exit
        // window, and the window — not the code — decides whether the pass is over (#299).
        void this.load();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    this.cleanups.push(
      () => document.removeEventListener('visibilitychange', onVisibility),
      context.services.bus.on('connectivity-changed', ({ online }) => {
        if (this.offlineNote) this.offlineNote.hidden = online;
        if (online && this.qrSlot) void this.refreshQr();
      }),
    );
    void this.load();
  }

  disconnectedCallback(): void {
    clearTimeout(this.qrTimer);
    clearTimeout(this.expiryTimer);
    clearInterval(this.clockTimer);
    this.wakeLock.release();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }

  private async load(): Promise<void> {
    // A code fetched while the screen was hidden must not land on the reloaded receipt.
    clearTimeout(this.qrTimer);
    const state = (await this.service?.load()) ?? {
      kind: 'failure' as const,
      error: unexpectedError(),
    };
    if (!this.isConnected) return;
    this.render(state);
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    if (state.kind === 'ready') {
      void this.wakeLock.acquire();
      void this.refreshQr();
    }
  }

  /** Reads the current signed code and schedules the next read at its refresh time. */
  private async refreshQr(): Promise<void> {
    clearTimeout(this.qrTimer);
    const copy = this.context?.strings.exitPass;
    const total = this.dataset['total'];
    const qr = await this.service?.qr();
    if (!this.isConnected || !this.qrSlot || !copy) return;
    if (!qr) {
      this.qrTimer = setTimeout(() => void this.refreshQr(), QR_RETRY_MS);
      return;
    }
    if (!qr.ok) {
      // The exit window closed on a pass that was still live: show `expired` at once. The server's
      // clock decides (the device clock can lag), so no local time check here. Any other failure
      // is worth retrying, with the code already on screen (#299).
      if (qr.error === 'receipt-expired') {
        if (this.receipt) this.markExpired(this.receipt);
      } else this.qrTimer = setTimeout(() => void this.refreshQr(), QR_RETRY_MS);
      return;
    }
    const { token, refreshAt } = qr.value;
    this.qrSlot.replaceChildren(renderQrSvg(token, copy.qrLabel(total ?? ''), 'at-qr exit-pass__qr'));
    this.qrSlot.dataset['token'] = token;
    const delay = nextQrDelay(refreshAt, Date.now());
    if (this.progress) {
      // Restart the refresh bar so it empties exactly when the next code arrives.
      this.progress.style.setProperty('--refresh-ms', `${delay}ms`);
      this.progress.classList.remove('exit-pass__progress--run');
      void this.progress.offsetWidth;
      this.progress.classList.add('exit-pass__progress--run');
    }
    this.qrTimer = setTimeout(() => void this.refreshQr(), delay);
  }

  /** Renders the expired state when the exit window closes, even if the shopper never leaves. */
  private scheduleExpiry(receipt: ReceiptDto): void {
    clearTimeout(this.expiryTimer);
    const remaining = Date.parse(receipt.expiresAt) - Date.now();
    if (!Number.isFinite(remaining)) return;
    this.expiryTimer = setTimeout(() => this.expire(), Math.max(0, remaining));
  }

  /** The pass is over: drop the live code and screen timer, and say so with the receipt summary. */
  private markExpired(receipt: ReceiptDto): void {
    clearTimeout(this.qrTimer);
    this.wakeLock.release();
    this.render({ kind: 'expired', receipt });
    this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }

  /** The window timer fired: render expired, or re-arm when a platform-clamped delay fired early. */
  private expire(): void {
    const receipt = this.receipt;
    if (!receipt || !this.isConnected) return;
    if (Date.parse(receipt.expiresAt) > Date.now()) {
      this.scheduleExpiry(receipt);
      return;
    }
    this.markExpired(receipt);
  }

  // ---------------------------------------------------------------- rendering

  private render(state: ExitPassState): void {
    const copy = this.context?.strings.exitPass;
    if (!copy) return;
    clearTimeout(this.expiryTimer);
    this.expiryTimer = undefined;
    this.receipt = null;
    this.qrSlot = null;
    this.progress = null;
    this.offlineNote = null;
    clearInterval(this.clockTimer);
    this.toggleAttribute('aria-busy', state.kind === 'loading');
    this.dataset['state'] = state.kind;

    switch (state.kind) {
      case 'loading': {
        const body = el('div', 'exit-pass__content');
        const skeleton = el('span', 'at-skeleton exit-pass__qr-skeleton');
        skeleton.setAttribute('aria-hidden', 'true');
        body.append(skeleton);
        this.replaceChildren(
          this.band({ title: copy.loading, titleClassName: 'exit-pass__loading-title' }),
          body,
        );
        return;
      }
      case 'ready':
        this.renderReady(copy, state.receipt);
        this.receipt = state.receipt;
        this.scheduleExpiry(state.receipt);
        return;
      case 'expired': {
        const body = this.message({
          icon: 'clock',
          title: copy.expired.title,
          body: copy.expired.body,
          aside: this.summary(copy, state.receipt),
        });
        this.replaceChildren(this.band(), body);
        return;
      }
      case 'not-ready': {
        const body = this.message({
          icon: 'receipt',
          title: copy.notReady.title,
          body: copy.notReady.body,
          action: this.link(copy.notReady.action, PATHS.checkout, 'at-button--secondary'),
        });
        this.replaceChildren(this.band(), body);
        return;
      }
      case 'failure': {
        this.replaceChildren(this.band(), this.failurePanel(copy, state.error));
        return;
      }
      case 'no-session': {
        this.replaceChildren(this.noSessionPanel(copy));
        return;
      }
    }
  }

  private renderReady(copy: Copy, receipt: ReceiptDto): void {
    const total = formatMoney(receipt.totalCentavos);
    this.dataset['total'] = total;

    const band = this.band({ title: copy.celebrate, lede: copy.lede });

    // The live card: ring, QR, clock and refresh bar.
    const card = el('section', 'exit-pass__card');
    card.setAttribute('aria-label', copy.heading);
    const ring = el('span', 'exit-pass__ring');
    ring.setAttribute('aria-hidden', 'true');
    const core = el('div', 'exit-pass__core');
    this.qrSlot = el('div', 'exit-pass__qr-slot');
    this.qrSlot.append(el('span', 'at-skeleton exit-pass__qr-skeleton'));

    const live = el('div', 'exit-pass__live');
    const badge = el('span', 'at-badge at-badge--brand at-badge--live', copy.live);
    const clock = el('time', 'exit-pass__clock');
    clock.setAttribute('aria-hidden', 'true');
    const tick = () => {
      const now = new Date();
      clock.textContent = formatClock(now);
      clock.dateTime = now.toISOString();
    };
    tick();
    this.clockTimer = setInterval(tick, 1_000);
    live.append(badge, clock);

    this.progress = el('span', 'exit-pass__progress');
    this.progress.setAttribute('aria-hidden', 'true');

    const price = el('at-price');
    price.setAttribute('size', 'lg');
    price.setAttribute('centavos', String(receipt.totalCentavos));
    const store = el('p', 'exit-pass__store', this.service?.session()?.store.name ?? '');
    core.append(this.qrSlot, this.progress, live, price, store);
    card.append(ring, core);

    const content = el('div', 'exit-pass__content');
    this.offlineNote = el('p', 'exit-pass__note exit-pass__note--offline');
    this.offlineNote.append(icon('offline'), el('span', '', copy.offline));
    this.offlineNote.hidden = this.service?.online ?? true;
    const hints = el('ul', 'exit-pass__hints');
    for (const [name, text] of [
      ['sun', copy.brightness],
      ['clock', copy.rotation],
    ] as const) {
      const item = el('li', 'exit-pass__note');
      item.append(icon(name), el('span', '', text));
      hints.append(item);
    }
    content.append(card, this.offlineNote, this.summary(copy, receipt), hints);

    const actions = el('div', 'exit-pass__actions');
    actions.append(this.link(copy.finish, PATHS.home, 'at-button--ghost'));

    this.replaceChildren(band, content, actions);
  }

  /** Paid time, reference, validity and the lines bought. */
  private summary(copy: Copy, receipt: ReceiptDto): HTMLElement {
    const section = el('section', 'at-surface exit-pass__summary');
    // The pass is valid; the mark only says the purchase moved no money (#397).
    if (receipt.simulated) {
      const mark = el('p', 'exit-pass__simulated', copy.simulated.badge);
      mark.setAttribute('role', 'status');
      section.append(mark, el('p', 'exit-pass__simulated-body', copy.simulated.body));
    }
    // A discounted receipt says why it is for less than the shelf prices (#330); a normal one
    // keeps exactly the previous summary.
    const pricing = this.context?.strings.pricing;
    if (receipt.discounts.length > 0 && pricing) {
      section.append(
        createPriceSummary({
          subtotalCentavos: receipt.subtotalCentavos,
          discounts: receipt.discounts,
          totalCentavos: receipt.totalCentavos,
          totalLabel: 'paid',
          copy: pricing,
        }),
      );
    }
    const facts = el('dl', 'exit-pass__facts');
    const fact = (term: string, value: string) => {
      const row = el('div', 'exit-pass__fact');
      row.append(el('dt', '', term), el('dd', '', value));
      facts.append(row);
    };
    fact(copy.facts.paid, formatTime(receipt.paidAt));
    if (receipt.paymentReference) fact(copy.facts.reference, receipt.paymentReference);
    fact(copy.facts.validUntil, formatTime(receipt.expiresAt));

    const items = receipt.lines.reduce((n, line) => n + (line.kind === 'unit' ? line.quantity : 1), 0);
    const details = el('details', 'exit-pass__lines');
    const summary = el('summary', 'exit-pass__lines-toggle');
    summary.append(el('span', '', copy.showItems(items)), icon('caret-right'));
    const list = el('ul', 'exit-pass__line-list');
    for (const line of receipt.lines) {
      const row = el('li', 'exit-pass__line');
      const name = el('span', 'exit-pass__line-name', line.name);
      const meta = el(
        'span',
        'exit-pass__line-meta',
        line.kind === 'unit'
          ? copy.unitLine(line.quantity, formatMoney(line.unitPriceCentavos))
          : formatWeight(line.grams),
      );
      const amount = el('at-price');
      amount.setAttribute('centavos', String(line.totalCentavos));
      const text = el('span', 'exit-pass__line-text');
      text.append(name, meta);
      row.append(text, amount);
      list.append(row);
    }
    details.append(summary, list);
    section.append(facts, details);
    return section;
  }

  /**
   * The store band. The check mark is the `aside`; `title` present on the loading and ready bands,
   * absent on the terminal states, whose `h1` lives in the empty state below.
   */
  private band(options: { title?: string; titleClassName?: string; lede?: string } = {}): HTMLElement {
    const context = this.context;
    const check = el('span', 'exit-pass__check');
    check.append(icon('check'));
    return createBand({
      appName: context?.strings.app.name ?? '',
      className: 'exit-pass__band',
      actions: context ? [createMenuTrigger(context.strings, context.openMenu)] : [],
      aside: check,
      ...(options.title === undefined
        ? {}
        : {
            title: options.title,
            ...(options.titleClassName === undefined ? {} : { titleClassName: options.titleClassName }),
            ...(options.lede === undefined ? {} : { lede: options.lede }),
          }),
    });
  }

  /**
   * The receipt could not be read: a full-screen error from the shared system (ADR-0015), with
   * what happened, retry (and auto-retry when offline) and the reference to show staff.
   */
  private failurePanel(copy: Copy, error: AppError): HTMLElement {
    const offline = error.kind === 'offline';
    const detail = offline ? copy.errors.offline : copy.errors.unavailable;
    return this.panel(
      error,
      detail,
      offline ? 'offline' : 'warning',
      [{ label: detail.action, recovery: { kind: 'retry' }, primary: true }],
      true,
    );
  }

  private noSessionPanel(copy: Copy): HTMLElement {
    return this.panel(
      appError({ kind: 'expired-visit', code: 'session-expired' }),
      copy.noSession,
      'qr-code',
      [{ label: copy.noSession.action, recovery: { kind: 'navigate', path: PATHS.home }, primary: true }],
      false,
    );
  }

  /** Renders one error through the shared primitive; retry re-reads the receipt. */
  private panel(
    error: AppError,
    errorCopy: ErrorCopy,
    iconName: ErrorIcon,
    actions: readonly ErrorAction[],
    support: boolean,
  ): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.receipt : location.pathname,
      at: new Date(),
      online: this.service?.online ?? true,
      userAgent: navigator.userAgent,
      copy: errorCopy,
      icon: iconName,
      actions,
    });
    return renderErrorState(
      presentation,
      {
        onRetry: () => {
          this.render({ kind: 'loading' });
          void this.load();
        },
        onNavigate: (path) => void this.context?.navigate(path),
      },
      { headingLevel: 1, retryOnOnline: error.kind === 'offline', showSupport: support },
    );
  }

  /** A quiet terminal state: icon, title, body and, when there is one, a next step. */
  private message(options: {
    readonly icon: string;
    readonly title: string;
    readonly body: string;
    readonly aside?: HTMLElement;
    readonly action?: HTMLElement;
  }): HTMLElement {
    return createEmptyState({ ...options, className: 'exit-pass__message' });
  }

  private link(label: string, href: string, variant: string): HTMLAnchorElement {
    const link = el('a', `at-button ${variant}`, label);
    link.href = href;
    return link;
  }
}
