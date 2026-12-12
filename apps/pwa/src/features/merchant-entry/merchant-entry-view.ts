import type { MerchantStoreDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import {
  presentError,
  renderErrorState,
  type AppError,
  type ErrorAction,
  type ErrorIcon,
} from '../../app/errors';
import { merchantDemoMode } from '../../app/demo-mode';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { createBand, el, icon, renderQrSvg } from '../../ui';
import { MerchantEntryService } from './merchant-entry.service';

type Copy = ViewContext['strings']['merchantEntry'];

type PreviewState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly store: MerchantStoreDto }
  | { readonly kind: 'session' }
  | { readonly kind: 'error'; readonly error: AppError };

/**
 * `/alta/tienda/:storeId/entrada`: the read-only entry QR of one of the seller's stores (ADR-0023).
 *
 * It exists because a seller may own several stores and no longer shares the shopper's entry
 * screen: `/s/:storeCode` belongs to the buyer role, and the router sends a seller back to `/alta`
 * (ADR-0020). The preview shows the same QR, code and link a shopper would use, but starts no
 * visit and has no shopper actions.
 */
export class MerchantEntryView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: MerchantEntryService | null = null;
  private state: PreviewState = { kind: 'loading' };
  /** A slow answer must not overwrite a newer retry's answer. */
  private request = 0;
  private pendingHeadingFocus = true;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('merchant-entry', 'at-screen');
    this.service = new MerchantEntryService(context.services);
    this.render();
    void this.load();
  }

  private async load(): Promise<void> {
    const service = this.service;
    if (!service) return;
    const request = ++this.request;
    this.state = { kind: 'loading' };
    this.render();
    const state = await service.load(this.context?.params['storeId'] ?? '');
    if (!this.isConnected || request !== this.request) return;
    this.state = state;
    this.render();
    // The shell's demo-mode notice follows the store whose entry QR is on screen.
    // HACKATHON(#31): remove after Hackatón México 2026
    if (state.kind === 'ready') {
      this.context?.services.bus.emit('demo-mode', merchantDemoMode([state.store]));
    }
    if (state.kind === 'session') {
      const back = encodeURIComponent(PATHS.merchantEntry(this.context?.params['storeId'] ?? ''));
      void this.context?.navigate(`${PATHS.access}?motivo=sesion&volver=${back}`, { replace: true });
      return;
    }
    if (this.pendingHeadingFocus) {
      this.pendingHeadingFocus = false;
      this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    }
  }

  private retry(): void {
    this.pendingHeadingFocus = true;
    void this.load();
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.merchantEntry;
    this.replaceChildren(this.band(copy), this.main(copy));
  }

  private band(copy: Copy): HTMLElement {
    const context = this.context;
    return createBand({
      appName: context?.strings.app.name ?? '',
      className: 'merchant-entry__band',
      actions: context ? [createMenuTrigger(context.strings, context.openMenu)] : [],
      title: copy.heading,
      lede: copy.lede,
    });
  }

  private main(copy: Copy): HTMLElement {
    const content = el('div', 'merchant-entry__content');
    if (this.state.kind === 'loading') {
      content.setAttribute('aria-busy', 'true');
      content.append(el('p', 'merchant-entry__loading', copy.loading));
      return content;
    }
    if (this.state.kind === 'session') return content;
    if (this.state.kind === 'error') {
      content.append(this.errorBody(copy, this.state.error));
      return content;
    }
    content.append(this.readyBody(copy, this.state.store));
    return content;
  }

  private readyBody(copy: Copy, store: MerchantStoreDto): HTMLElement {
    const origin = typeof location === 'undefined' ? '' : location.origin;
    const entryUrl = `${origin}${PATHS.storeEntry(store.entryCode)}`;
    const card = el('section', 'at-surface merchant-entry__card');
    card.append(renderQrSvg(entryUrl, copy.qrLabel(store.name), 'at-qr merchant-entry__qr'));
    card.append(
      el('p', 'merchant-entry__store', store.branch ? `${store.name} · ${store.branch}` : store.name),
    );

    const code = el('p', 'merchant-entry__value');
    code.append(el('span', 'merchant-entry__label', copy.codeLabel));
    code.append(el('code', 'merchant-entry__code', store.entryCode));

    const link = el('p', 'merchant-entry__value');
    link.append(el('span', 'merchant-entry__label', copy.urlLabel));
    link.append(el('code', 'merchant-entry__code merchant-entry__url', entryUrl));

    card.append(code, link);
    card.append(this.backLink(copy));
    return card;
  }

  private backLink(copy: Copy): HTMLElement {
    const back = el('a', 'at-button at-button--secondary at-button--block merchant-entry__back', copy.back);
    back.href = PATHS.merchantOnboarding;
    const trail = el('span', 'at-button__trail');
    trail.append(icon('arrow-right'));
    back.append(trail);
    return back;
  }

  private errorBody(copy: Copy, error: AppError): HTMLElement {
    const context = this.context;
    const strings = context?.strings;
    if (!strings) return el('div');
    const missing = error.kind === 'not-found';
    const offline = error.kind === 'offline';
    const missingAction: ErrorAction = {
      label: copy.missing.action,
      recovery: { kind: 'navigate', path: PATHS.merchantOnboarding },
      primary: true,
    };
    const retry: ErrorAction = { label: copy.retry, recovery: { kind: 'retry' }, primary: true };
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.merchantOnboarding : location.pathname,
      at: new Date(),
      online: context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy: missing ? copy.missing : offline ? copy.errors.offline : copy.errors.unavailable,
      icon: (missing ? 'store' : offline ? 'offline' : 'warning') as ErrorIcon,
      actions: missing ? [missingAction] : [retry],
    });
    const panel = renderErrorState(
      presentation,
      { onRetry: () => this.retry() },
      {
        headingLevel: 2,
        retryOnOnline: offline,
        showSupport: !missing && !offline,
      },
    );
    panel.classList.add('merchant-entry__error');
    return panel;
  }
}
