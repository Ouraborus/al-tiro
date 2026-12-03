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
import { logoMarkSvg } from '../../ui';
import type { EntryState } from './store-entry-state';
import { StoreEntryService } from './store-entry.service';

type Copy = ViewContext['strings']['storeEntry'];

/** Builds an element with a class and, optionally, text (never HTML). */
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
 * Screen 1 — store entry (`/s/:storeCode`). The shopper arrives from the QR at the door and is
 * one tap away from scanning. Rendering and events only; decisions live in
 * `StoreEntryService` and `store-entry-state.ts`.
 */
export class StoreEntryView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: StoreEntryService | null = null;
  private state: EntryState = { kind: 'loading' };
  private stopListening: (() => void) | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('store-entry');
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
      case 'welcome':
        this.removeAttribute('aria-busy');
        this.replaceChildren(
          this.band(state.session.store.name, copy.heading, copy.lede),
          this.welcomeBody(copy, state),
          this.actions(...this.cameraNote(copy, state.askCamera), this.startButton(copy, state.askCamera)),
        );
        return;
      case 'resume': {
        this.removeAttribute('aria-busy');
        const startOver = el('button', 'at-button at-button--ghost at-button--block', copy.resume.startOver);
        startOver.type = 'button';
        startOver.addEventListener('click', () => void this.load(true));
        this.replaceChildren(
          this.band(state.session.store.name, copy.resume.heading, copy.resume.lede),
          this.resumeBody(copy, state.session.cart.itemCount, state.session.cart.totalCentavos),
          this.actions(this.primaryLink(copy.resume.continue, PATHS.scanner), startOver),
        );
        return;
      }
      case 'error':
        this.removeAttribute('aria-busy');
        this.replaceChildren(this.band(null, null, null), this.errorPanel(copy, state.error));
        return;
    }
  }

  /** The store band. `heading` null: the h1 lives in the body (errors). */
  private band(storeName: string | null, heading: string | null, lede: string | null): HTMLElement {
    const band = el('header', 'at-band store-entry__band');
    const top = el('div', 'at-band__top');
    const wordmark = el('span', 'at-wordmark');
    wordmark.innerHTML = logoMarkSvg;
    wordmark.append(this.context?.strings.app.name ?? '');
    top.append(wordmark);
    if (this.context) top.append(createMenuTrigger(this.context.strings, this.context.openMenu));
    band.append(top);
    if (heading === null) return band;

    const body = el('div', 'at-band__body');
    if (storeName !== null) {
      const chip = el('span', 'at-chip');
      chip.append(icon('store'), storeName);
      body.append(chip);
    } else {
      body.append(el('span', 'at-skeleton store-entry__chip-skeleton'));
    }
    const h1 = el('h1', storeName === null ? 'store-entry__loading-title' : 'at-display', heading);
    h1.tabIndex = -1;
    body.append(h1);
    if (lede !== null) body.append(el('p', 'at-band__lede', lede));
    band.append(body);
    return band;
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

  private welcomeBody(copy: Copy, state: Extract<EntryState, { kind: 'welcome' }>): HTMLElement {
    const content = el('div', 'store-entry__content');
    const steps = this.steps(copy);

    // A simulated store says so before the shopper scans anything: nobody is charged here.
    if (state.session.store.paymentMode === 'demo') content.append(this.demoNote(copy));

    if (state.firstVisit) {
      const section = el('section', 'store-entry__how');
      const title = el('h2', 'store-entry__section-title', copy.howItWorks);
      title.id = 'store-entry-how';
      section.setAttribute('aria-labelledby', title.id);
      section.append(title, steps);
      content.append(section);
    } else {
      // Returning shoppers already know the drill: keep it one tap away.
      const details = el('details', 'store-entry__how store-entry__how--collapsed');
      const summary = el('summary', 'store-entry__summary');
      summary.append(el('span', '', copy.howItWorksAgain), icon('caret-right'));
      details.append(summary, steps);
      content.append(details);
    }

    // Merchant discovery: a store owner who opens the shopper link can register their own store.
    const merchant = el('a', 'store-entry__merchant-link', copy.merchantLink);
    merchant.href = PATHS.merchantOnboarding;
    content.append(merchant);
    return content;
  }

  /**
   * Why we will ask for the camera, right above the button that makes the browser ask
   * (modern-web-guidance "privacy": context next to the action, before the prompt).
   */
  private cameraNote(copy: Copy, askCamera: boolean): HTMLElement[] {
    if (!askCamera) return [];
    const note = el('p', 'store-entry__camera-note');
    note.id = 'store-entry-camera-note';
    note.append(icon('scan'), el('span', '', copy.cameraNote));
    return [note];
  }

  private demoNote(copy: Copy): HTMLElement {
    const note = el('p', 'store-entry__demo-note');
    const badge = el('span', 'at-badge at-badge--waiting');
    badge.append(icon('info'), copy.demoNote.badge);
    note.append(badge, el('span', '', copy.demoNote.body));
    return note;
  }

  /** The open visit's cart: one row, like the cart screen will show it. */
  private resumeBody(copy: Copy, items: number, totalCentavos: number): HTMLElement {
    const content = el('div', 'store-entry__content');
    const list = el('ul', 'at-list at-surface');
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
    content.append(list);
    return content;
  }

  private steps(copy: Copy): HTMLOListElement {
    const list = el('ol', 'at-list at-surface store-entry__steps');
    copy.steps.forEach((step, index) => {
      const row = el('li', 'at-row');
      const number = el('span', 'at-row__lead store-entry__step-number', String(index + 1));
      number.setAttribute('aria-hidden', 'true');
      const body = el('span', 'at-row__body');
      body.append(el('span', 'at-row__title', step.title), el('span', 'at-row__meta', step.body));
      row.append(number, body);
      list.append(row);
    });
    return list;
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

  private startButton(copy: Copy, askCamera: boolean): HTMLButtonElement {
    const button = el('button', 'at-button at-button--primary at-button--block');
    button.type = 'button';
    const label = el('span', '', copy.start);
    const trail = el('span', 'at-button__trail');
    trail.append(icon('arrow-right'));
    button.append(label, trail);
    if (askCamera) button.setAttribute('aria-describedby', 'store-entry-camera-note');
    button.addEventListener('click', async () => {
      if (button.getAttribute('aria-busy') === 'true') return;
      button.setAttribute('aria-busy', 'true');
      label.textContent = copy.starting;
      await this.service?.begin(askCamera);
      await this.context?.navigate(PATHS.scanner);
    });
    return button;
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
