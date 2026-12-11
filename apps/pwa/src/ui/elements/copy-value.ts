let instances = 0;

/** How long the success check stays before the copy icon returns. */
const COPIED_MS = 1_500;

/** A tick between an empty live region and the message, so screen readers treat it as new. */
const ANNOUNCE_MS = 100;

/**
 * `<at-copy-value value label copied-label fallback-label>`: one tap copies `value` to the
 * clipboard. It shows the value in monospace with a decorative copy icon and is at least 44 px
 * tall, so it also works in the aisle on the reference phone.
 *
 * - The accessible name says what is being copied and includes the visible value (WCAG 2.5.3),
 *   for example "Copiar el correo del Comprador: comprador@al-tiro.mx".
 * - Success swaps the icon for a check for 1.5 s and announces `copied-label` through a polite
 *   live region. The button is never disabled: copying is idempotent and a retry stays possible.
 * - If the Clipboard API is missing or rejects, the value text is selected for a manual copy and
 *   `fallback-label` is announced. The element never throws.
 * - Every label and the value are attributes: the UI owns no copy.
 *
 * With reduced motion the icon changes without any animation.
 */
export class AtCopyValue extends HTMLElement {
  static readonly observedAttributes = ['value', 'label', 'copied-label', 'fallback-label'];

  private readonly key = `at-copy-value-${++instances}`;
  private button: HTMLButtonElement | null = null;
  private valueNode: HTMLElement | null = null;
  private iconNode: HTMLElement | null = null;
  private live: HTMLElement | null = null;
  private resetTimer: ReturnType<typeof setTimeout> | undefined;
  private announceTimer: ReturnType<typeof setTimeout> | undefined;
  private lastMessage = '';

  get value(): string {
    return this.getAttribute('value') ?? '';
  }

  set value(value: string) {
    this.setAttribute('value', value);
  }

  connectedCallback(): void {
    if (!this.button) this.build();
    this.sync();
  }

  disconnectedCallback(): void {
    clearTimeout(this.resetTimer);
    clearTimeout(this.announceTimer);
  }

  attributeChangedCallback(): void {
    if (this.button) this.sync();
  }

  /** Copies the current value. Public so a screen can reuse the same behaviour without a tap. */
  async copy(): Promise<void> {
    const value = this.value;
    if (value.length === 0) return;
    try {
      const writeText = navigator.clipboard?.writeText;
      if (typeof writeText !== 'function') throw new Error('Clipboard API unavailable');
      await writeText.call(navigator.clipboard, value);
      this.showCopied();
    } catch {
      this.selectValue();
      this.announce(this.getAttribute('fallback-label') ?? '');
    }
  }

  private build(): void {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'at-copy-value__button';

    const value = document.createElement('span');
    value.className = 'at-copy-value__value';
    value.id = `${this.key}-value`;

    const icon = document.createElement('span');
    icon.className = 'at-icon at-copy-value__icon';
    icon.setAttribute('aria-hidden', 'true');

    button.append(value, icon);
    button.addEventListener('click', () => {
      void this.copy();
    });

    const live = document.createElement('p');
    live.className = 'at-visually-hidden';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');

    this.append(button, live);
    this.button = button;
    this.valueNode = value;
    this.iconNode = icon;
    this.live = live;
  }

  private sync(): void {
    const value = this.value;
    if (this.valueNode) this.valueNode.textContent = value;
    const label = this.getAttribute('label');
    if (this.button) {
      if (label) this.button.setAttribute('aria-label', label);
      else this.button.removeAttribute('aria-label');
    }
    this.setIcon('copy');
  }

  private showCopied(): void {
    this.setIcon('check');
    this.button?.classList.add('at-copy-value--copied');
    this.announce(this.getAttribute('copied-label') ?? '');
    clearTimeout(this.resetTimer);
    this.resetTimer = setTimeout(() => {
      this.setIcon('copy');
      this.button?.classList.remove('at-copy-value--copied');
    }, COPIED_MS);
  }

  private setIcon(name: 'copy' | 'check'): void {
    this.iconNode?.style.setProperty('--icon', `var(--icon-${name})`);
  }

  /**
   * Selects the visible value so it can be copied by hand. Best effort on purpose: a browser
   * without the Selection API still gets the announced fallback message.
   */
  private selectValue(): void {
    const node = this.valueNode;
    if (!node) return;
    try {
      const doc = this.ownerDocument;
      const range = doc.createRange();
      range.selectNodeContents(node);
      const selection = doc.defaultView?.getSelection?.() ?? null;
      if (!selection) return;
      selection.removeAllRanges();
      selection.addRange(range);
    } catch {
      // Selecting is a fallback for a fallback; never break the button over it.
    }
  }

  private announce(text: string): void {
    const live = this.live;
    if (!live || text.length === 0) return;
    live.textContent = '';
    clearTimeout(this.announceTimer);
    this.announceTimer = setTimeout(() => {
      // VoiceOver skips a message identical to the previous one from the same region.
      const message = text === this.lastMessage ? `${text}\u00A0` : text;
      this.lastMessage = text;
      live.textContent = message;
    }, ANNOUNCE_MS);
  }
}
