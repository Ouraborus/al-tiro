export type ErrorStateTone = 'danger' | 'warning' | 'info';
export type ErrorStateHeadingLevel = 1 | 2 | 3;

const TONES: readonly ErrorStateTone[] = ['danger', 'warning', 'info'];
const DEFAULT_TONE: ErrorStateTone = 'danger';
const DEFAULT_HEADING_LEVEL: ErrorStateHeadingLevel = 2;
const DEFAULT_ICON = 'warning';
const ICON_TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isTone(value: string | null): value is ErrorStateTone {
  return value !== null && (TONES as readonly string[]).includes(value);
}

function asHeadingLevel(value: string | null): ErrorStateHeadingLevel {
  const level = Number(value ?? DEFAULT_HEADING_LEVEL);
  return level === 1 || level === 2 || level === 3 ? level : DEFAULT_HEADING_LEVEL;
}

/**
 * `<at-error-state heading="…" body="…" icon="offline" tone="info" heading-level="1"
 *    retry-on-online>…actions…</at-error-state>`
 *
 * The single presentational primitive for error UI (light DOM, like the rest of the kit). It never
 * owns copy: every visible string arrives as an attribute or as children. The element is an
 * `alert` so a state inserted after a failure is announced at once; the heading is focusable
 * (`tabindex="-1"`) so the app can move focus to the start of the message with `focusHeading()`
 * without scrolling the page. Children are appended into `extra` (the app puts its actions and the
 * support reference there). `retry-on-online` re-emits a bubbling `retry` event once per reconnect
 * so the app can retry the failed request; the element does not retry by itself.
 */
export class AtErrorState extends HTMLElement {
  static readonly observedAttributes = [
    'heading',
    'body',
    'icon',
    'tone',
    'heading-level',
    'retry-on-online',
  ] as const;

  #section: HTMLElement | null = null;
  #glyph: HTMLElement | null = null;
  #heading: HTMLHeadingElement | null = null;
  #body: HTMLParagraphElement | null = null;
  #extra: HTMLElement | null = null;
  #view: Window | null = null;
  #listeningOnline = false;
  #observer: MutationObserver | null = null;
  readonly #onOnline = (): void => {
    this.dispatchEvent(new CustomEvent('retry', { bubbles: true }));
  };

  connectedCallback(): void {
    this.setAttribute('role', 'alert');
    this.#view = this.ownerDocument.defaultView ?? window;

    // Reconnecting keeps the rendered structure; only a first connect (or a host whose content
    // was replaced) builds it, so a move never duplicates the section.
    if (this.#section === null || this.#section.parentNode !== this) this.#build();
    this.#adoptStrayChildren();
    this.#syncAll();
    this.#syncOnlineListener();

    // The parser can append markup children after connectedCallback has run; adopt them when
    // they arrive so they still land inside `extra` instead of beside the section.
    this.#observer ??= new MutationObserver(() => this.#adoptStrayChildren());
    this.#observer.observe(this, { childList: true });
  }

  disconnectedCallback(): void {
    this.#stopListeningOnline();
    this.#observer?.disconnect();
    this.#observer = null;
    this.#view = null;
  }

  override append(...nodes: (Node | string)[]): void {
    if (this.#extra === null) {
      super.append(...nodes);
      return;
    }
    this.#extra.append(...nodes);
  }

  override replaceChildren(...nodes: (Node | string)[]): void {
    if (this.#extra === null) {
      super.replaceChildren(...nodes);
      return;
    }
    this.#extra.replaceChildren(...nodes);
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    switch (name) {
      case 'heading':
      case 'heading-level':
        this.#syncHeading();
        break;
      case 'body':
        this.#syncBody();
        break;
      case 'icon':
        this.#syncIcon();
        break;
      case 'tone':
        this.#syncTone();
        break;
      case 'retry-on-online':
        this.#syncOnlineListener();
        break;
    }
  }

  /** Focuses the heading without scrolling: the app calls it after inserting a full-screen error. */
  focusHeading(): void {
    this.#heading?.focus({ preventScroll: true });
  }

  /** Where the app appends its action buttons and support line. Falls back to the host before connect. */
  get extra(): HTMLElement {
    return this.#extra ?? this;
  }

  #build(): void {
    const section = document.createElement('section');
    section.className = 'at-error';

    const iconTile = document.createElement('span');
    iconTile.className = 'at-empty__icon at-error__icon';
    const glyph = document.createElement('span');
    glyph.className = 'at-icon';
    glyph.setAttribute('aria-hidden', 'true');
    iconTile.append(glyph);

    const heading = this.#createHeading();

    const extra = document.createElement('div');
    extra.className = 'at-error__extra';
    for (const node of [...this.childNodes]) extra.append(node);

    section.append(iconTile, heading, extra);
    super.replaceChildren(section);

    this.#section = section;
    this.#glyph = glyph;
    this.#heading = heading;
    this.#body = null;
    this.#extra = extra;
  }

  #createHeading(): HTMLHeadingElement {
    const heading = document.createElement(`h${this.#headingLevel()}`);
    heading.className = 'at-error__heading';
    heading.tabIndex = -1;
    heading.textContent = this.getAttribute('heading') ?? '';
    return heading;
  }

  #adoptStrayChildren(): void {
    const section = this.#section;
    const extra = this.#extra;
    if (section === null || extra === null) return;
    // The host's content was replaced from underneath (innerHTML): rebuild around the new nodes
    // instead of moving them into a detached `extra`.
    if (section.parentNode !== this) {
      this.#build();
      this.#syncAll();
      return;
    }
    for (const node of [...this.childNodes]) {
      if (node !== section) extra.append(node);
    }
  }

  #syncAll(): void {
    this.#syncTone();
    this.#syncIcon();
    this.#syncHeading();
    this.#syncBody();
  }

  #syncHeading(): void {
    const heading = this.#heading;
    if (heading === null) return;
    const level = this.#headingLevel();
    if (heading.tagName === `H${level}`) {
      const text = this.getAttribute('heading') ?? '';
      // Same-value writes still replace the text node; skip them so the alert region is not re-announced.
      if (heading.textContent !== text) heading.textContent = text;
      return;
    }
    // Changing the level replaces the heading; keep the message focused for keyboard users.
    const next = this.#createHeading();
    const hadFocus = heading === heading.ownerDocument.activeElement;
    heading.replaceWith(next);
    this.#heading = next;
    if (hadFocus) next.focus({ preventScroll: true });
  }

  #syncBody(): void {
    const section = this.#section;
    const extra = this.#extra;
    if (section === null || extra === null) return;
    const text = this.getAttribute('body');
    if (text === null || text === '') {
      this.#body?.remove();
      this.#body = null;
      return;
    }
    if (this.#body === null) {
      const body = document.createElement('p');
      body.className = 'at-error__body';
      section.insertBefore(body, extra);
      this.#body = body;
    }
    if (this.#body.textContent !== text) this.#body.textContent = text;
  }

  #syncIcon(): void {
    const icon = this.getAttribute('icon') ?? '';
    const name = ICON_TOKEN.test(icon) ? icon : DEFAULT_ICON;
    this.#glyph?.style.setProperty('--icon', `var(--icon-${name})`);
  }

  #syncTone(): void {
    const section = this.#section;
    if (section === null) return;
    const tone = this.#tone();
    for (const candidate of TONES) section.classList.toggle(`at-error--${candidate}`, candidate === tone);
  }

  #tone(): ErrorStateTone {
    const tone = this.getAttribute('tone');
    return isTone(tone) ? tone : DEFAULT_TONE;
  }

  #headingLevel(): ErrorStateHeadingLevel {
    return asHeadingLevel(this.getAttribute('heading-level'));
  }

  #syncOnlineListener(): void {
    if (this.hasAttribute('retry-on-online') && this.isConnected) this.#listenOnline();
    else this.#stopListeningOnline();
  }

  #listenOnline(): void {
    if (this.#listeningOnline) return;
    const view = this.#view ?? this.ownerDocument.defaultView ?? window;
    view.addEventListener('online', this.#onOnline);
    this.#view = view;
    this.#listeningOnline = true;
  }

  #stopListeningOnline(): void {
    if (!this.#listeningOnline) return;
    this.#view?.removeEventListener('online', this.#onOnline);
    this.#listeningOnline = false;
  }
}
