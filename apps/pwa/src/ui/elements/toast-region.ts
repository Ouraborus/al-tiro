export type ToastTone = 'info' | 'success' | 'danger';

export interface ToastOptions {
  readonly tone?: ToastTone;
  /** How long the toast stays, in ms. Danger toasts stay longer by default. */
  readonly durationMs?: number;
}

const ICON: Record<ToastTone, string> = { info: 'info', success: 'check-circle', danger: 'warning' };

/**
 * `<at-toast-region>` — one per app. `region.show('Leche agregada', { tone: 'success' })`.
 * The region is a polite live region; danger toasts use role="alert" to be announced at once.
 * Toasts are short confirmations; anything the shopper must act on belongs on the screen.
 */
export class AtToastRegion extends HTMLElement {
  static readonly MAX_VISIBLE = 2;

  connectedCallback(): void {
    this.setAttribute('role', 'status');
    this.setAttribute('aria-live', 'polite');
  }

  show(message: string, { tone = 'info', durationMs }: ToastOptions = {}): HTMLElement {
    const toast = document.createElement('div');
    toast.className = `at-toast at-toast--${tone}`;
    if (tone === 'danger') toast.setAttribute('role', 'alert');

    const icon = document.createElement('span');
    icon.className = 'at-icon';
    icon.style.setProperty('--icon', `var(--icon-${ICON[tone]})`);
    icon.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = message;
    toast.append(icon, text);

    this.append(toast);
    while (this.children.length > AtToastRegion.MAX_VISIBLE) this.firstElementChild?.remove();

    const timeout = durationMs ?? (tone === 'danger' ? 6000 : 3500);
    setTimeout(() => this.dismiss(toast), timeout);
    return toast;
  }

  dismiss(toast: HTMLElement): void {
    if (!toast.isConnected) return;
    toast.dataset['leaving'] = '';
    const remove = () => toast.remove();
    toast.addEventListener('transitionend', remove, { once: true });
    setTimeout(remove, 400); // in case no transition runs (reduced motion)
  }
}
