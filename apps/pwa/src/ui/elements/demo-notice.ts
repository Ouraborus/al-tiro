/** Fired when the shopper or merchant collapses or expands the notice. */
export interface DemoNoticeToggleDetail {
  readonly collapsed: boolean;
}

export const DEMO_NOTICE_TOGGLE = 'at-demo-notice-toggle';

let instances = 0;

/**
 * `<at-demo-notice heading body strip-label collapse-label expand-label [collapsed]>`: the app's
 * one demo-mode notice (#213, #398).
 *
 * It is **part of the layout, never an overlay**: the shell seats it inside the current screen's
 * band heading block, under the title, so it can never cover the h1, the running total or a
 * primary action at any width. Because the shell re-homes the element after a screen re-renders,
 * the notice also survives full re-renders (checkout, merchant screens). The camera scanner paints
 * its own fixed header, so there the notice is the first row of the block that holds the `h1`
 * (above the title) and starts folded: at 200 % text the scanner's fixed dock would otherwise close
 * over it and a pointer user could not reach the strip or the card's control.
 *
 * - Expanded: a card with a first-row collapse control and the heading and body below it; the
 *   control stays reachable when the card is taller than the screen at 200 % text.
 * - Collapsed: a full-width, labelled strip (`strip-label`, e.g. "Modo demostración · pagos
 *   simulados") that is a 44 px+ target and opens the card again. It is never an unlabelled
 *   "Demo" chip: the visible strip label starts the accessible name (WCAG 2.5.3) and a visually
 *   hidden hint says what tapping does.
 * - Shown expanded, its text is announced politely through its own live region. Expanding
 *   announces the text again. Collapsing keeps focus (on the strip) and expanding keeps it (on
 *   the card's button), so keyboard users never lose their place when a control disappears.
 * - A screen swap detaches and re-attaches the element; a pending announcement is delivered once
 *   it is back in the document, and it is not repeated on every step of the same journey.
 *
 * The element owns no copy (every label is an attribute) and no persistence: it reflects the
 * state in `collapsed` and emits `at-demo-notice-toggle`; the app decides how long a collapse
 * lasts. `hidden` on the host removes it entirely.
 */
export class AtDemoNotice extends HTMLElement {
  static readonly observedAttributes = [
    'heading',
    'body',
    'strip-label',
    'collapse-label',
    'expand-label',
    'collapsed',
  ];

  private readonly key = `at-demo-notice-${++instances}`;
  private card: HTMLElement | null = null;
  private headingNode: HTMLElement | null = null;
  private bodyNode: HTMLElement | null = null;
  private collapseButton: HTMLButtonElement | null = null;
  private strip: HTMLButtonElement | null = null;
  private stripLabel: HTMLElement | null = null;
  private stripHint: HTMLElement | null = null;
  private live: HTMLElement | null = null;
  private announceTimer: ReturnType<typeof setTimeout> | undefined;
  /** An announcement was requested and has not reached the live region yet. */
  private pendingAnnouncement = true;
  /** The 100 ms delay between clearing and writing the live region is running. */
  private announcing = false;

  get collapsed(): boolean {
    return this.hasAttribute('collapsed');
  }

  set collapsed(value: boolean) {
    this.toggleAttribute('collapsed', value);
  }

  connectedCallback(): void {
    if (!this.card) this.build();
    this.sync();
    // The shell moves the element between screens: a pending announcement waits for this moment.
    this.flushAnnouncement();
  }

  disconnectedCallback(): void {
    // The screen was swapped and the notice is about to be re-homed: keep the announcement
    // pending instead of dropping it, so it is read once in the new screen.
    if (!this.announcing) return;
    clearTimeout(this.announceTimer);
    this.announcing = false;
    this.pendingAnnouncement = true;
  }

  attributeChangedCallback(): void {
    if (this.card) this.sync();
  }

  /** Collapses the notice to its strip. User-initiated: emits the toggle event. */
  collapse(): void {
    if (this.collapsed) return;
    const hadFocus = this.card?.contains(document.activeElement) ?? false;
    this.collapsed = true;
    // The card (and its button) went away: keep the keyboard where the user left it.
    if (hadFocus) this.strip?.focus({ preventScroll: true });
    this.emit();
  }

  /** Opens the card from the strip. User-initiated: emits the toggle event and announces. */
  expand(): void {
    if (!this.collapsed) return;
    const hadFocus = this.strip === document.activeElement;
    this.collapsed = false;
    if (hadFocus) this.collapseButton?.focus({ preventScroll: true });
    this.emit();
    this.announce();
  }

  /**
   * Re-announces the notice politely (when the app shows it again on another screen, or when the
   * user expands it). The text is cleared first, so the same sentence is read again; if the
   * element is detached before the announcement lands, it is retried after it is re-attached.
   */
  announce(): void {
    this.pendingAnnouncement = true;
    this.flushAnnouncement();
  }

  private flushAnnouncement(): void {
    const live = this.live;
    if (live === null || !this.pendingAnnouncement || this.announcing) return;
    if (!this.isConnected || this.hidden || this.collapsed) return;
    this.pendingAnnouncement = false;
    this.announcing = true;
    live.textContent = '';
    clearTimeout(this.announceTimer);
    // A tick between clearing and writing makes screen readers treat it as a new message.
    this.announceTimer = setTimeout(() => {
      this.announcing = false;
      this.announceTimer = undefined;
      if (!this.isConnected || this.hidden || this.collapsed) {
        this.pendingAnnouncement = true;
        return;
      }
      live.textContent = [this.getAttribute('heading'), this.getAttribute('body')]
        .filter((part): part is string => part !== null && part !== '')
        .join('. ');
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

    const strip = document.createElement('button');
    strip.type = 'button';
    strip.className = 'at-demo-notice__strip';
    strip.setAttribute('aria-controls', card.id);
    const stripMark = document.createElement('span');
    stripMark.className = 'at-icon at-demo-notice__icon';
    stripMark.style.setProperty('--icon', 'var(--icon-info)');
    stripMark.setAttribute('aria-hidden', 'true');
    // The visible label starts the accessible name (WCAG 2.5.3); the hint says what tapping does.
    const stripLabel = document.createElement('span');
    stripLabel.className = 'at-demo-notice__strip-label';
    const stripHint = document.createElement('span');
    stripHint.className = 'at-visually-hidden';
    const caret = document.createElement('span');
    caret.className = 'at-icon at-demo-notice__caret';
    caret.style.setProperty('--icon', 'var(--icon-caret-right)');
    caret.setAttribute('aria-hidden', 'true');
    strip.append(stripMark, stripLabel, stripHint, caret);
    strip.addEventListener('click', () => this.expand());

    const live = document.createElement('p');
    live.className = 'at-visually-hidden';
    // `aria-live` without `role="status"`: the notice can live inside a screen that has its own
    // status region (the scanner), and two `[role="status"]` would break those selectors.
    live.setAttribute('aria-live', 'polite');
    live.setAttribute('aria-atomic', 'true');

    this.append(strip, card, live);
    this.card = card;
    this.headingNode = heading;
    this.bodyNode = body;
    this.collapseButton = collapse;
    this.strip = strip;
    this.stripLabel = stripLabel;
    this.stripHint = stripHint;
    this.live = live;
  }

  private sync(): void {
    const collapsed = this.collapsed;
    if (this.headingNode) this.headingNode.textContent = this.getAttribute('heading') ?? '';
    if (this.bodyNode) this.bodyNode.textContent = this.getAttribute('body') ?? '';
    if (this.collapseButton) this.collapseButton.textContent = this.getAttribute('collapse-label') ?? '';
    if (this.stripLabel) this.stripLabel.textContent = this.getAttribute('strip-label') ?? '';
    const hint = this.getAttribute('expand-label');
    if (this.stripHint) this.stripHint.textContent = hint ? `. ${hint}` : '';
    if (this.card) this.card.hidden = collapsed;
    if (this.strip) {
      this.strip.hidden = !collapsed;
      this.strip.setAttribute('aria-expanded', String(!collapsed));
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
