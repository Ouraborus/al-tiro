/** Fired when the shopper or merchant collapses or expands the notice. */
export interface DemoNoticeToggleDetail {
  readonly collapsed: boolean;
}

export const DEMO_NOTICE_TOGGLE = 'at-demo-notice-toggle';

let instances = 0;

/**
 * `<at-demo-notice heading body chip-label collapse-label expand-label [collapsed]>`: a compact
 * notice that floats at the top of the screen and says the app runs in demo mode (no real
 * payments). It never covers the bottom thumb zone, where the primary actions live.
 *
 * - Expanded, it is a small ink card below the band's top row (back, store chip and menu stay
 *   reachable) with a text button that collapses it.
 * - Collapsed, it shrinks to a 44 px chip at the end of that line, so it stays discoverable; the
 *   chip expands it again.
 * - Shown expanded, its text is announced through a polite live region, without moving focus.
 *   Collapsing moves focus to the chip only when focus was inside the card, and expanding from
 *   the chip moves it to the card's button, so keyboard users never lose their place.
 *
 * The element owns no copy (every label is an attribute) and no persistence: it reflects the
 * state in `collapsed` and emits `at-demo-notice-toggle`; the app decides how long a collapse
 * lasts. `hidden` on the host removes it entirely.
 */
export class AtDemoNotice extends HTMLElement {
  static readonly observedAttributes = [
    'heading',
    'body',
    'chip-label',
    'collapse-label',
    'expand-label',
    'collapsed',
  ];

  private readonly key = `at-demo-notice-${++instances}`;
  private card: HTMLElement | null = null;
  private headingNode: HTMLElement | null = null;
  private bodyNode: HTMLElement | null = null;
  private collapseButton: HTMLButtonElement | null = null;
  private chip: HTMLButtonElement | null = null;
  private chipLabel: HTMLElement | null = null;
  private chipHint: HTMLElement | null = null;
  private live: HTMLElement | null = null;
  private announceTimer: ReturnType<typeof setTimeout> | undefined;

  get collapsed(): boolean {
    return this.hasAttribute('collapsed');
  }

  set collapsed(value: boolean) {
    this.toggleAttribute('collapsed', value);
  }

  connectedCallback(): void {
    if (!this.card) this.build();
    this.sync();
    if (!this.collapsed && !this.hidden) this.announce();
  }

  disconnectedCallback(): void {
    clearTimeout(this.announceTimer);
  }

  attributeChangedCallback(): void {
    if (this.card) this.sync();
  }

  /** Shrinks the notice to its chip. User-initiated: emits the toggle event. */
  collapse(): void {
    if (this.collapsed) return;
    const hadFocus = this.card?.contains(document.activeElement) ?? false;
    this.collapsed = true;
    if (hadFocus) this.chip?.focus({ preventScroll: true });
    this.emit();
  }

  /** Opens the card from the chip. User-initiated: emits the toggle event. */
  expand(): void {
    if (!this.collapsed) return;
    const hadFocus = this.chip === document.activeElement;
    this.collapsed = false;
    if (hadFocus) this.collapseButton?.focus({ preventScroll: true });
    this.emit();
  }

  /**
   * Re-announces the notice politely (for example when the app shows it again on another
   * screen). The text is cleared first, so the same sentence is read again.
   */
  announce(): void {
    const live = this.live;
    if (!live) return;
    live.textContent = '';
    clearTimeout(this.announceTimer);
    // A tick between clearing and writing makes screen readers treat it as a new message.
    this.announceTimer = setTimeout(() => {
      const heading = this.getAttribute('heading') ?? '';
      const body = this.getAttribute('body') ?? '';
      live.textContent = [heading, body].filter(Boolean).join('. ');
    }, 100);
  }

  private build(): void {
    const card = document.createElement('section');
    card.className = 'at-demo-notice__card';
    card.id = `${this.key}-card`;
    card.setAttribute('aria-labelledby', `${this.key}-heading`);

    const mark = document.createElement('span');
    mark.className = 'at-icon at-demo-notice__icon';
    mark.style.setProperty('--icon', 'var(--icon-info)');
    mark.setAttribute('aria-hidden', 'true');

    const text = document.createElement('div');
    text.className = 'at-demo-notice__text';
    const heading = document.createElement('p');
    heading.className = 'at-demo-notice__heading';
    heading.id = `${this.key}-heading`;
    const body = document.createElement('p');
    body.className = 'at-demo-notice__body';
    text.append(heading, body);

    const collapse = document.createElement('button');
    collapse.type = 'button';
    collapse.className = 'at-demo-notice__collapse';
    collapse.addEventListener('click', () => this.collapse());

    card.append(mark, text, collapse);

    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'at-demo-notice__chip';
    chip.setAttribute('aria-controls', card.id);
    const chipMark = document.createElement('span');
    chipMark.className = 'at-icon at-demo-notice__icon';
    chipMark.style.setProperty('--icon', 'var(--icon-info)');
    chipMark.setAttribute('aria-hidden', 'true');
    // The visible word starts the accessible name (WCAG 2.5.3); the hint says what tapping does.
    const chipLabel = document.createElement('span');
    const chipHint = document.createElement('span');
    chipHint.className = 'at-visually-hidden';
    chip.append(chipMark, chipLabel, chipHint);
    chip.addEventListener('click', () => this.expand());

    const live = document.createElement('p');
    live.className = 'at-visually-hidden';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');

    this.append(chip, card, live);
    this.card = card;
    this.headingNode = heading;
    this.bodyNode = body;
    this.collapseButton = collapse;
    this.chip = chip;
    this.chipLabel = chipLabel;
    this.chipHint = chipHint;
    this.live = live;
  }

  private sync(): void {
    const collapsed = this.collapsed;
    if (this.headingNode) this.headingNode.textContent = this.getAttribute('heading') ?? '';
    if (this.bodyNode) this.bodyNode.textContent = this.getAttribute('body') ?? '';
    if (this.collapseButton) this.collapseButton.textContent = this.getAttribute('collapse-label') ?? '';
    if (this.chipLabel) this.chipLabel.textContent = this.getAttribute('chip-label') ?? '';
    const hint = this.getAttribute('expand-label');
    if (this.chipHint) this.chipHint.textContent = hint ? `. ${hint}` : '';
    if (this.card) this.card.hidden = collapsed;
    if (this.chip) {
      this.chip.hidden = !collapsed;
      this.chip.setAttribute('aria-expanded', String(!collapsed));
    }
  }

  private emit(): void {
    this.dispatchEvent(
      new CustomEvent<DemoNoticeToggleDetail>(DEMO_NOTICE_TOGGLE, {
        detail: { collapsed: this.collapsed },
        bubbles: true,
      }),
    );
  }
}
