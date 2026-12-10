import { createMenuTrigger } from '../../app/app-menu';
import {
  presentError,
  renderErrorState,
  type AppError,
  type ErrorAction,
  type ErrorCopy,
  type ErrorIcon,
} from '../../app/errors';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { createBand, el, icon } from '../../ui';
import type { EntryState } from './store-entry-state';
import { StoreEntryService } from './store-entry.service';

type Copy = ViewContext['strings']['storeEntry'];

/**
 * Screen 1 — store entry (`/s/:storeCode`). The shopper arrives from the QR at the door; a
 * signed-in buyer goes straight to the scanner (#341), so this screen only renders while the
 * visit opens and when a decision is needed (an open cart in another store, a paid visit) or the
 * store cannot be opened. Rendering and events only; decisions live in `StoreEntryService`.
 */
export class StoreEntryView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: StoreEntryService | null = null;
  private state: EntryState = { kind: 'loading' };
  private stopListening: (() => void) | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('store-entry', 'at-screen');
    this.service = new StoreEntryService(context.services);
    // Offline at the door: enter by ourselves as soon as the connection returns.
    this.stopListening = context.services.bus.on('connectivity-changed', ({ online }) => {
      if (online && this.state.kind === 'error' && this.state.error.kind === 'offline') {
        void this.load();
      }
    });
    this.render();
    void this.load();
  }

  disconnectedCallback(): void {
    this.stopListening?.();
    this.stopListening = null;
  }

  private get code(): string {
    return this.context?.params['storeCode'] ?? '';
  }

  private async load(fresh = false): Promise<void> {
    if (!this.service) return;
    this.setState({ kind: 'loading' });
    this.setState(await this.service.enter(this.code, { fresh }));
  }

  private setState(next: EntryState): void {
    const wasLoading = this.state.kind === 'loading';
    this.state = next;
    if (!this.isConnected) return;
    this.render();
    // The result replaces the loading screen: move focus to its heading so it is announced.
    if (wasLoading && next.kind !== 'loading') {
      this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    }
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.storeEntry;
    const state = this.state;
    switch (state.kind) {
      case 'loading':
        this.replaceChildren(this.band(null, copy.loading, null), this.loadingBody());
        this.setAttribute('aria-busy', 'true');
        return;
      case 'scanner':
        this.removeAttribute('aria-busy');
        this.replaceChildren(this.band(null, null, null), this.loadingBody());
        // The visit is ready: no intermediate tap. `replace` keeps the QR out of the back stack,
        // so "back" from the scanner goes home instead of bouncing through this screen (#341).
        void context.navigate(PATHS.scanner, { replace: true });
        return;
      case 'resume': {
        this.removeAttribute('aria-busy');
        const paid = state.reason === 'paid';
        const startOver = el(
          'button',
          'at-button at-button--ghost at-button--block',
          paid ? copy.resume.paid.startOver : copy.resume.startOver,
        );
        startOver.type = 'button';
        startOver.addEventListener('click', () => void this.load(true));
        const primary = paid
          ? this.primaryLink(copy.resume.paid.receipt, PATHS.receipt)
          : this.primaryLink(copy.resume.continue, PATHS.scanner);
        this.replaceChildren(
          this.band(
            state.session.store.name,
            paid ? copy.resume.paid.heading : copy.resume.heading,
            paid ? copy.resume.paid.lede : copy.resume.lede,
          ),
          this.resumeBody(copy, state.session.cart.itemCount, state.session.cart.totalCentavos),
          this.actions(primary, startOver),
        );
        return;
      }
      case 'session':
        this.removeAttribute('aria-busy');
        this.replaceChildren(this.band(null, null, null), this.loadingBody());
        // The account cookie is gone: the one login is the only way back into this store, and it
        // returns the buyer to the same QR afterwards (ADR-0020).
        void context.navigate(
          `${PATHS.access}?motivo=sesion&volver=${encodeURIComponent(PATHS.storeEntry(this.code))}`,
          { replace: true },
        );
        return;
      case 'error':
        this.removeAttribute('aria-busy');
        this.replaceChildren(this.band(null, null, null), this.errorPanel(copy, state.error));
        return;
    }
  }

  /** The store band. `heading` null: the h1 lives in the body (errors). */
  private band(storeName: string | null, heading: string | null, lede: string | null): HTMLElement {
    const context = this.context;
    const actions = context ? [createMenuTrigger(context.strings, context.openMenu)] : [];
    return createBand({
      appName: context?.strings.app.name ?? '',
      className: 'store-entry__band',
      actions,
      ...(heading === null
        ? {}
        : {
            store: storeName,
            title: heading,
            titleClassName: storeName === null ? 'store-entry__loading-title' : 'at-display',
            ...(lede === null ? {} : { lede }),
          }),
    });
  }

  private loadingBody(): HTMLElement {
    const content = el('div', 'store-entry__content');
    const list = el('div', 'at-surface store-entry__skeleton');
    list.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) {
      const row = el('div', 'store-entry__skeleton-row');
      row.append(
        el('span', 'at-skeleton store-entry__skeleton-lead'),
        el('span', 'at-skeleton store-entry__skeleton-line'),
      );
      list.append(row);
    }
    content.append(list);
    return content;
  }

  /** The open visit's cart: one row inside the bezel, the way the cart screen will show it. */
  private resumeBody(copy: Copy, items: number, totalCentavos: number): HTMLElement {
    const content = el('div', 'store-entry__content');
    const tray = el('div', 'at-bezel');
    const core = el('div', 'at-bezel__core store-entry__resume');
    const list = el('ul', 'at-list');
    const row = el('li', 'at-row');
    const lead = el('span', 'at-row__lead');
    lead.append(icon('basket'));
    const body = el('span', 'at-row__body');
    body.append(
      el('span', 'at-row__title', copy.resume.cartTitle),
      el('span', 'at-row__meta', copy.resume.items(items)),
    );
    const trail = el('span', 'at-row__trail');
    const price = el('at-price');
    price.setAttribute('centavos', String(totalCentavos));
    trail.append(price);
    row.append(lead, body, trail);
    list.append(row);
    core.append(list);
    tray.append(core);
    content.append(tray);
    return content;
  }

  /**
   * The store could not be opened: full-screen shared error state (ADR-0015) with the band on
   * top, so the failure is announced and the next step is a real action.
   */
  private errorPanel(copy: Copy, error: AppError): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const notFound = error.kind === 'not-found';
    const detail = notFound
      ? copy.errors.notFound
      : error.kind === 'offline'
        ? copy.errors.offline
        : copy.errors.unavailable;
    const iconName: ErrorIcon = notFound ? 'store' : error.kind === 'offline' ? 'offline' : 'warning';
    const action: ErrorAction = notFound
      ? { label: detail.action ?? '', recovery: { kind: 'navigate', path: PATHS.home }, primary: true }
      : { label: detail.action ?? '', recovery: { kind: 'retry' }, primary: true };
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.home : location.pathname,
      at: new Date(),
      online: this.context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy: detail as ErrorCopy,
      icon: iconName,
      actions: [action],
    });
    return renderErrorState(
      presentation,
      {
        onRetry: () => void this.load(),
        onNavigate: (path) => void this.context?.navigate(path),
      },
      {
        headingLevel: 1,
        retryOnOnline: error.kind === 'offline',
        // A QR that is not ours is not a reportable failure; a server/offline one is.
        showSupport: !notFound,
      },
    );
  }

  private primaryLink(label: string, href: string): HTMLAnchorElement {
    const link = el('a', 'at-button at-button--primary at-button--block');
    link.href = href;
    const trail = el('span', 'at-button__trail');
    trail.append(icon('arrow-right'));
    link.append(el('span', '', label), trail);
    return link;
  }

  /** The bottom action area, in the thumb zone. */
  private actions(...children: HTMLElement[]): HTMLElement {
    const bar = el('div', 'store-entry__actions');
    bar.append(...children);
    return bar;
  }
}
