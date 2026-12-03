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
import { formatMoney, logoMarkSvg, renderQrSvg } from '../../ui';
import { formatClock, formatTime, nextQrDelay, type ExitPassState } from './exit-pass-state';
import { ScreenWakeLock } from './exit-pass-wake-lock';
import { ExitPassService } from './exit-pass.service';

type Copy = ViewContext['strings']['exitPass'];

/** Retry a failed QR read this soon (the previous code is still valid for a while). */
const QR_RETRY_MS = 3_000;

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
  private cleanups: (() => void)[] = [];
  private qrSlot: HTMLElement | null = null;
  private progress: HTMLElement | null = null;
  private offlineNote: HTMLElement | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('exit-pass');
    this.service = new ExitPassService(context.services);
    this.render({ kind: 'loading' });

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        this.wakeLock.forget();
        if (this.qrSlot) {
          void this.wakeLock.acquire();
          void this.refreshQr();
        }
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
    clearInterval(this.clockTimer);
    this.wakeLock.release();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }

  private async load(): Promise<void> {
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
    this.qrSlot.replaceChildren(renderQrSvg(qr.token, copy.qrLabel(total ?? ''), 'at-qr exit-pass__qr'));
    this.qrSlot.dataset['token'] = qr.token;
    const delay = nextQrDelay(qr.refreshAt, Date.now());
    if (this.progress) {
      // Restart the refresh bar so it empties exactly when the next code arrives.
      this.progress.style.setProperty('--refresh-ms', `${delay}ms`);
      this.progress.classList.remove('exit-pass__progress--run');
      void this.progress.offsetWidth;
      this.progress.classList.add('exit-pass__progress--run');
    }
    this.qrTimer = setTimeout(() => void this.refreshQr(), delay);
  }

  // ---------------------------------------------------------------- rendering

  private render(state: ExitPassState): void {
    const copy = this.context?.strings.exitPass;
    if (!copy) return;
    this.qrSlot = null;
    this.progress = null;
    this.offlineNote = null;
    clearInterval(this.clockTimer);
    this.toggleAttribute('aria-busy', state.kind === 'loading');
    this.dataset['state'] = state.kind;

    switch (state.kind) {
      case 'loading': {
        const h1 = el('h1', 'exit-pass__loading-title', copy.loading);
        h1.tabIndex = -1;
        const body = el('div', 'exit-pass__content');
        const skeleton = el('span', 'at-skeleton exit-pass__qr-skeleton');
        skeleton.setAttribute('aria-hidden', 'true');
        body.append(skeleton);
        this.replaceChildren(this.band(h1, null), body);
        return;
      }
      case 'ready':
        this.renderReady(copy, state.receipt);
        return;
      case 'expired': {
        const body = this.message('clock', copy.expired.title, copy.expired.body);
        body.append(this.summary(copy, state.receipt));
        this.replaceChildren(this.band(null, null), body);
        return;
      }
      case 'not-ready': {
        const body = this.message('receipt', copy.notReady.title, copy.notReady.body);
        body.append(this.link(copy.notReady.action, PATHS.checkout, 'at-button--secondary'));
        this.replaceChildren(this.band(null, null), body);
        return;
      }
      case 'failure': {
        this.replaceChildren(this.band(null, null), this.failurePanel(copy, state.error));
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

    const h1 = el('h1', 'at-display', copy.celebrate);
    h1.tabIndex = -1;
    const band = this.band(h1, copy.lede);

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
          : `${line.grams} g`,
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

  private band(heading: HTMLElement | null, lede: string | null): HTMLElement {
    const band = el('header', 'at-band exit-pass__band');
    const top = el('div', 'at-band__top');
    const wordmark = el('span', 'at-wordmark');
    wordmark.innerHTML = logoMarkSvg;
    wordmark.append(this.context?.strings.app.name ?? '');
    top.append(wordmark);
    if (this.context) top.append(createMenuTrigger(this.context.strings, this.context.openMenu));
    band.append(top);
    if (heading) {
      const body = el('div', 'at-band__body');
      const check = el('span', 'exit-pass__check');
      check.append(icon('check'));
      body.append(check, heading);
      if (lede) body.append(el('p', 'at-band__lede', lede));
      band.append(body);
    }
    return band;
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

  private message(iconName: string, title: string, body: string): HTMLElement {
    const section = el('section', 'at-empty exit-pass__message');
    const badge = el('span', 'at-empty__icon');
    badge.append(icon(iconName));
    const h1 = el('h1', '', title);
    h1.tabIndex = -1;
    section.append(badge, h1, el('p', 'at-empty__body', body));
    return section;
  }

  private link(label: string, href: string, variant: string): HTMLAnchorElement {
    const link = el('a', `at-button ${variant}`, label);
    link.href = href;
    return link;
  }
}
