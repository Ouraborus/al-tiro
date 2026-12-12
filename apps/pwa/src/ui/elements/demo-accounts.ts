import { icon } from '../dom';

/** One account row: the role's visible name, its email and the copy button's accessible name. */
export interface DemoAccountItem {
  readonly roleLabel: string;
  readonly email: string;
  readonly copyLabel: string;
  /** With `pick`: the row button's accessible name; it starts with the visible role and email. */
  readonly pickLabel?: string;
  /** With `pick`: what is announced once the row filled the form. */
  readonly pickedLabel?: string;
}

/** Fired with `pick` when the visitor taps an account: the screen fills its sign-in form. */
export interface DemoAccountPickDetail {
  readonly email: string;
}

export const DEMO_ACCOUNT_PICK = 'at-demo-account-pick';

/** Fired when the visitor collapses or expands the card. */
export interface DemoAccountsToggleDetail {
  readonly collapsed: boolean;
}

export const DEMO_ACCOUNTS_TOGGLE = 'at-demo-accounts-toggle';

let instances = 0;

/**
 * `<at-demo-accounts title lede password password-label password-copy-label password-copied-label
 * email-copied-label fallback-label chip-label collapse-label expand-label [collapsed]>`: the
 * published demo accounts as a compact floating card (#383), owned by the login screen.
 *
 * - Expanded: a header with the title and the fold control, a one-line lede, the shared password
 *   and the four accounts, each value a `<at-copy-value>` button.
 * - Collapsed: a 44 px chip with `chip-label` that opens it again.
 * - The element owns no copy and no persistence: every label is an attribute, `accounts` carries
 *   the shared data, and `at-demo-accounts-toggle` lets the app remember the choice.
 * - With `pick` (the login, #393) every account row is one button that fills the sign-in form
 *   through `at-demo-account-pick`: no copying, so the shared password row is not shown.
 * - Its placement lives in the shared feedback stylesheet (#399): in the page flow on phones, open
 *   by default and folded to the "Cuentas de prueba" chip in the same place; in flow below the
 *   login card on tablets and fixed beside it from 64rem. On a phone the card is compact (2×2 role
 *   buttons, the email stays in the accessible name and shows from 48rem), its header keeps the
 *   fold control reachable and its height is capped so 200 % text scrolls inside it.
 */
export class AtDemoAccounts extends HTMLElement {
  static readonly observedAttributes = [
    'title',
    'lede',
    'password',
    'password-label',
    'password-copy-label',
    'password-copied-label',
    'email-copied-label',
    'fallback-label',
    'chip-label',
    'collapse-label',
    'expand-label',
    'collapsed',
    'pick',
  ];

  private readonly key = `at-demo-accounts-${++instances}`;
  private accountItems: readonly DemoAccountItem[] = [];
  private card: HTMLElement | null = null;
  private titleNode: HTMLElement | null = null;
  private ledeNode: HTMLElement | null = null;
  private passwordLabelNode: HTMLElement | null = null;
  private passwordCopy: HTMLElement | null = null;
  private passwordRow: HTMLElement | null = null;
  private list: HTMLElement | null = null;
  private collapseButton: HTMLButtonElement | null = null;
  private collapseLabelNode: HTMLElement | null = null;
  private chip: HTMLButtonElement | null = null;
  private chipLabel: HTMLElement | null = null;
  private chipHint: HTMLElement | null = null;
  private live: HTMLElement | null = null;
  private announceTimer: ReturnType<typeof setTimeout> | undefined;
  private hasConnected = false;

  get accounts(): readonly DemoAccountItem[] {
    return this.accountItems;
  }

  set accounts(accounts: readonly DemoAccountItem[]) {
    this.accountItems = accounts;
    if (this.card) this.sync();
  }

  /** Rows fill the screen's form instead of copying (#393). */
  get pick(): boolean {
    return this.hasAttribute('pick');
  }

  get collapsed(): boolean {
    return this.hasAttribute('collapsed');
  }

  set collapsed(value: boolean) {
    this.toggleAttribute('collapsed', value);
  }

  connectedCallback(): void {
    const firstConnection = !this.hasConnected;
    if (!this.card) this.build();
    this.sync();
    this.hasConnected = true;
    // A re-render moves the element between parents; only the first arrival is announced.
    if (firstConnection && !this.collapsed && !this.hidden) this.announce();
  }

  disconnectedCallback(): void {
    clearTimeout(this.announceTimer);
  }

  attributeChangedCallback(): void {
    if (this.card) this.sync();
  }

  /** Shrinks the card to its chip. User-initiated: emits the toggle event. */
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
    this.announce();
    this.emit();
  }

  /**
   * Announces the card politely (title and lede), without moving focus. The text is cleared first
   * so the same sentence is read again after a collapse and expand.
   */
  announce(): void {
    const live = this.live;
    if (!live) return;
    live.textContent = '';
    clearTimeout(this.announceTimer);
    this.announceTimer = setTimeout(() => {
      const title = this.getAttribute('title') ?? '';
      const lede = this.getAttribute('lede') ?? '';
      live.textContent = [title, lede].filter(Boolean).join('. ');
    }, 100);
  }

  private build(): void {
    const card = document.createElement('section');
    card.className = 'at-demo-accounts__card';
    card.id = `${this.key}-card`;
    card.setAttribute('aria-labelledby', `${this.key}-title`);

    const head = document.createElement('div');
    head.className = 'at-demo-accounts__head';

    const title = document.createElement('p');
    title.className = 'at-demo-accounts__title';
    title.id = `${this.key}-title`;

    // The fold control lives in the header (#399): a phone card is height-capped and scrolls
    // inside, so the way out has to sit at the top, not at the end of a long list. On a phone it
    // is a 44 px icon button; from 48rem the full label shows inside a pill.
    const collapse = document.createElement('button');
    collapse.type = 'button';
    collapse.className = 'at-demo-accounts__collapse';
    collapse.addEventListener('click', () => this.collapse());
    const collapseIcon = icon('caret-right');
    collapseIcon.classList.add('at-demo-accounts__collapse-icon');
    const collapseLabel = document.createElement('span');
    collapseLabel.className = 'at-demo-accounts__collapse-label';
    collapse.append(collapseIcon, collapseLabel);
    head.append(title, collapse);

    const lede = document.createElement('p');
    lede.className = 'at-demo-accounts__lede';

    const password = document.createElement('div');
    password.className = 'at-demo-accounts__password';
    const passwordLabel = document.createElement('span');
    passwordLabel.className = 'at-demo-accounts__label';
    const passwordCopy = document.createElement('at-copy-value');
    password.append(passwordLabel, passwordCopy);

    const list = document.createElement('ul');
    list.className = 'at-demo-accounts__list';

    card.append(head, lede, password, list);

    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'at-demo-accounts__chip';
    chip.setAttribute('aria-controls', card.id);
    const chipMark = icon('user');
    chipMark.classList.add('at-demo-accounts__icon');
    // The visible words start the accessible name (WCAG 2.5.3); the hint says what tapping does.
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
    this.titleNode = title;
    this.ledeNode = lede;
    this.passwordLabelNode = passwordLabel;
    this.passwordCopy = passwordCopy;
    this.passwordRow = password;
    this.list = list;
    this.collapseButton = collapse;
    this.collapseLabelNode = collapseLabel;
    this.chip = chip;
    this.chipLabel = chipLabel;
    this.chipHint = chipHint;
    this.live = live;
  }

  private sync(): void {
    const collapsed = this.collapsed;
    if (this.titleNode) this.titleNode.textContent = this.getAttribute('title') ?? '';
    if (this.ledeNode) this.ledeNode.textContent = this.getAttribute('lede') ?? '';
    if (this.passwordLabelNode) {
      this.passwordLabelNode.textContent = this.getAttribute('password-label') ?? '';
    }
    if (this.passwordCopy) {
      this.passwordCopy.setAttribute('value', this.getAttribute('password') ?? '');
      this.passwordCopy.setAttribute('label', this.getAttribute('password-copy-label') ?? '');
      this.passwordCopy.setAttribute('copied-label', this.getAttribute('password-copied-label') ?? '');
      this.passwordCopy.setAttribute('fallback-label', this.getAttribute('fallback-label') ?? '');
    }
    if (this.collapseLabelNode) {
      this.collapseLabelNode.textContent = this.getAttribute('collapse-label') ?? '';
    }
    if (this.chipLabel) this.chipLabel.textContent = this.getAttribute('chip-label') ?? '';
    const hint = this.getAttribute('expand-label');
    if (this.chipHint) this.chipHint.textContent = hint ? `. ${hint}` : '';
    // Picking fills the password too, so the row that only exists to copy it goes away.
    if (this.passwordRow) this.passwordRow.hidden = this.pick;
    this.renderAccounts();
    if (this.card) this.card.hidden = collapsed;
    if (this.chip) {
      this.chip.hidden = !collapsed;
      this.chip.setAttribute('aria-expanded', String(!collapsed));
    }
  }

  private renderAccounts(): void {
    const list = this.list;
    if (!list) return;
    const emailCopied = this.getAttribute('email-copied-label') ?? '';
    const fallback = this.getAttribute('fallback-label') ?? '';
    list.replaceChildren(
      ...this.accountItems.map((account) => {
        const item = document.createElement('li');
        item.className = 'at-demo-accounts__row';
        const role = document.createElement('span');
        role.className = 'at-demo-accounts__role';
        role.textContent = account.roleLabel;
        if (this.pick) {
          // One target per account: role and email inside the button, the whole row is tappable.
          const pick = document.createElement('button');
          pick.type = 'button';
          pick.className = 'at-demo-accounts__pick';
          if (account.pickLabel) pick.setAttribute('aria-label', account.pickLabel);
          const email = document.createElement('span');
          email.className = 'at-demo-accounts__email';
          email.textContent = account.email;
          const arrow = icon('arrow-right');
          arrow.classList.add('at-demo-accounts__pick-icon');
          pick.append(role, email, arrow);
          pick.addEventListener('click', () => this.picked(account));
          item.append(pick);
          return item;
        }
        const copy = document.createElement('at-copy-value');
        copy.setAttribute('value', account.email);
        copy.setAttribute('label', account.copyLabel);
        copy.setAttribute('copied-label', emailCopied);
        copy.setAttribute('fallback-label', fallback);
        item.append(role, copy);
        return item;
      }),
    );
  }

  private picked(account: DemoAccountItem): void {
    this.dispatchEvent(
      new CustomEvent<DemoAccountPickDetail>(DEMO_ACCOUNT_PICK, {
        detail: { email: account.email },
        bubbles: true,
      }),
    );
    const live = this.live;
    if (!live || !account.pickedLabel) return;
    live.textContent = '';
    clearTimeout(this.announceTimer);
    const text = account.pickedLabel;
    this.announceTimer = setTimeout(() => {
      live.textContent = text;
    }, 100);
  }

  private emit(): void {
    this.dispatchEvent(
      new CustomEvent<DemoAccountsToggleDetail>(DEMO_ACCOUNTS_TOGGLE, {
        detail: { collapsed: this.collapsed },
        bubbles: true,
      }),
    );
  }
}
