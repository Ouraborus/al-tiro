import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { createWordmark, el, icon } from '../../ui';

type Copy = ViewContext['strings']['mcp'];

interface Item {
  readonly name: string;
  readonly body: string;
}

interface Snippet {
  readonly label: string;
  readonly copy: string;
  readonly text: string;
}

/** Where the server and its reference live, as the issue requires. */
const REPO_URL = 'https://github.com/Ouraborus/al-tiro';
const CODE_URL = `${REPO_URL}/tree/main/apps/mcp`;
const DOCS_URL = `${REPO_URL}/blob/main/docs/integrations/mcp.md`;

/** How long the copy check and its status stay before resetting. */
const COPIED_MS = 2_000;
const FAILED_MS = 6_000;

let instances = 0;

/**
 * Public MCP server page (`/mcp`, #422). A reading page like the privacy notice, but with the
 * phase-1 facts from `docs/integrations/mcp.md` and `apps/mcp/README.md`: a local stdio server run
 * from the repository, the three resources, the prompt and the two tools, its hard boundaries, two
 * copyable setup snippets and the planned phases. The page never claims a hosted endpoint.
 */
export class McpView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private readonly uid = `mcp-${++instances}`;
  private meta: { node: HTMLMetaElement; content: string | null } | null = null;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly resets = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();
  private readonly announcements = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
  private lastMessage = '';

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('mcp', 'at-screen');
    const copy = context.strings.mcp;
    this.applyDescription(copy.description);
    this.replaceChildren(this.band(context, copy), this.content(copy));
  }

  disconnectedCallback(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.restoreDescription();
  }

  /** Local band: the wordmark now leads back to the public landing, and the tags state the mode. */
  private band(context: ViewContext, copy: Copy): HTMLElement {
    const band = el('header', 'at-band mcp__band');
    const top = el('div', 'at-band__top');
    const wordmark = createWordmark(context.strings.app.name);
    const wordmarkLink = el('a', 'at-wordmark mcp__wordmark');
    wordmarkLink.href = PATHS.landing;
    wordmarkLink.append(...wordmark.childNodes);
    top.append(wordmarkLink);

    const body = el('div', 'at-band__body');
    const title = el('h1', 'mcp__title', copy.title);
    title.tabIndex = -1;
    const tags = el('div', 'mcp__tags');
    tags.append(
      el('span', 'at-chip mcp__tag', copy.tags.phase),
      el('span', 'at-chip mcp__tag', copy.tags.local),
    );
    body.append(title, el('p', 'at-band__lede mcp__lede', copy.lede), tags);
    band.append(top, body);
    return band;
  }

  private content(copy: Copy): HTMLElement {
    const article = el('article', 'mcp__content');
    article.append(
      this.whatSection(copy),
      this.todaySection(copy),
      this.limitsSection(copy),
      this.trySection(copy),
      this.nextSection(copy),
      this.linksSection(copy),
    );
    const home = el('a', 'at-button at-button--secondary at-button--block mcp__home', copy.home);
    home.href = PATHS.landing;
    article.append(home);
    return article;
  }

  /** A section whose heading names it, so the headings double as landmarks. */
  private section(title: string, key: string, badge?: { text: string; tone: string }): HTMLElement {
    const node = el('section', 'mcp__section');
    const heading = el('h2', 'mcp__heading', title);
    heading.id = `${this.uid}-${key}`;
    node.setAttribute('aria-labelledby', heading.id);
    if (badge) {
      const head = el('div', 'mcp__section-head');
      const classes = ['at-badge', 'mcp__badge', badge.tone].filter(Boolean).join(' ');
      head.append(heading, el('span', classes, badge.text));
      node.append(head);
    } else {
      node.append(heading);
    }
    return node;
  }

  private whatSection(copy: Copy): HTMLElement {
    const node = this.section(copy.what.title, 'what');
    for (const paragraph of copy.what.paragraphs) node.append(el('p', 'mcp__text', paragraph));
    return node;
  }

  private todaySection(copy: Copy): HTMLElement {
    const node = this.section(copy.today.title, 'today', {
      text: copy.today.badge,
      tone: 'at-badge--brand',
    });
    node.append(el('p', 'mcp__text', copy.today.lede));
    const catalog = el('div', 'mcp__catalog at-surface');
    const groups = copy.today.groups;
    catalog.append(
      this.group(groups.resources.title, groups.resources.items, 'info'),
      this.group(groups.prompt.title, [groups.prompt.item], 'list'),
      this.group(groups.tools.title, groups.tools.items, 'scales'),
    );
    node.append(catalog);
    return node;
  }

  private group(title: string, items: readonly Item[], iconName: string): HTMLElement {
    const group = el('div', 'mcp__group');
    const head = el('div', 'mcp__group-head');
    const tile = el('span', 'mcp__tile');
    tile.append(icon(iconName));
    head.append(tile, el('h3', 'mcp__group-title', title));
    const list = el('ul', 'mcp__items');
    for (const item of items) {
      const row = el('li', 'mcp__item');
      row.append(el('code', 'mcp__item-name', item.name), el('p', 'mcp__item-text', item.body));
      list.append(row);
    }
    group.append(head, list);
    return group;
  }

  private limitsSection(copy: Copy): HTMLElement {
    const node = this.section(copy.limits.title, 'limits');
    node.append(el('p', 'mcp__text', copy.limits.lede));
    const list = el('ul', 'mcp__limits');
    for (const item of copy.limits.items) {
      const row = el('li', 'mcp__limit');
      const mark = icon('shield');
      mark.classList.add('mcp__limit-icon');
      row.append(mark, el('p', 'mcp__limit-text', item));
      list.append(row);
    }
    node.append(list);
    return node;
  }

  private trySection(copy: Copy): HTMLElement {
    const node = this.section(copy.tryIt.title, 'try');
    const notice = el('div', 'mcp__notice');
    const noticeIcon = icon('info');
    noticeIcon.classList.add('mcp__notice-icon');
    notice.append(noticeIcon, el('p', 'mcp__notice-text', copy.tryIt.local));
    node.append(
      notice,
      this.snippet(copy.tryIt.snippets.commands, 'commands'),
      this.snippet(copy.tryIt.snippets.client, 'client'),
      el('p', 'mcp__hint', copy.tryIt.pathHint),
    );
    return node;
  }

  /**
   * A code block a phone can read and copy: it scrolls sideways inside the page, carries a
   * region label and a 44 px copy button, and writes its feedback into a live status region
   * outside the button.
   */
  private snippet(snippet: Snippet, key: string): HTMLElement {
    const figure = el('figure', 'mcp__snippet');
    const caption = el('figcaption', 'mcp__snippet-head');
    const label = el('span', 'mcp__snippet-label', snippet.label);
    label.id = `${this.uid}-${key}-label`;
    const button = el('button', 'at-button at-button--secondary at-button--small mcp__copy');
    button.type = 'button';
    const buttonIcon = icon('copy');
    buttonIcon.classList.add('mcp__copy-icon');
    button.append(buttonIcon, el('span', 'mcp__copy-label', snippet.copy));
    caption.append(label, button);

    const status = el('p', 'mcp__copy-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const pre = el('pre', 'mcp__pre');
    pre.setAttribute('role', 'region');
    pre.setAttribute('aria-labelledby', label.id);
    pre.tabIndex = 0;
    const code = el('code', 'mcp__code', snippet.text);
    pre.append(code);
    button.addEventListener('click', () => void this.copyCode(code, button, buttonIcon, status));
    figure.append(caption, status, pre);
    return figure;
  }

  private nextSection(copy: Copy): HTMLElement {
    const node = this.section(copy.next.title, 'next', { text: copy.next.planned, tone: '' });
    node.append(el('p', 'mcp__text', copy.next.lede));
    const phases = el('ol', 'mcp__phases');
    for (const phase of copy.next.phases) {
      const row = el('li', 'mcp__phase');
      row.append(
        el('span', 'at-badge mcp__phase-step', phase.step),
        el('h3', 'mcp__phase-title', phase.title),
        el('p', 'mcp__phase-text', phase.body),
      );
      phases.append(row);
    }
    node.append(phases, el('p', 'mcp__hint', copy.next.note));
    return node;
  }

  private linksSection(copy: Copy): HTMLElement {
    const node = this.section(copy.links.title, 'links');
    const actions = el('div', 'mcp__links');
    actions.append(
      this.externalLink(copy.links.code, CODE_URL),
      this.externalLink(copy.links.docs, DOCS_URL),
      this.externalLink(copy.links.repo, REPO_URL, 'at-button--ghost'),
    );
    node.append(el('p', 'mcp__text', copy.links.lede), actions);
    return node;
  }

  private externalLink(label: string, href: string, extra = ''): HTMLAnchorElement {
    const link = el('a', `at-button at-button--secondary at-button--block ${extra}`.trim(), label);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  private async copyCode(
    code: HTMLElement,
    button: HTMLButtonElement,
    buttonIcon: HTMLElement,
    status: HTMLElement,
  ): Promise<void> {
    const text = code.textContent ?? '';
    if (text.length === 0) return;
    try {
      const writeText = navigator.clipboard?.writeText;
      if (typeof writeText !== 'function') throw new Error('Clipboard API unavailable');
      await writeText.call(navigator.clipboard, text);
      this.reportCopy(button, buttonIcon, status, true);
    } catch {
      this.selectText(code);
      this.reportCopy(button, buttonIcon, status, false);
    }
  }

  /**
   * Success swaps the icon for a check and announces "Copiado"; a failed write selects the code
   * for a manual copy and announces what to do. The button stays enabled, so retries work.
   */
  private reportCopy(
    button: HTMLButtonElement,
    buttonIcon: HTMLElement,
    status: HTMLElement,
    ok: boolean,
  ): void {
    const copy = this.context?.strings.mcp.tryIt;
    if (!copy) return;
    this.cancel(this.resets.get(button));
    this.cancel(this.announcements.get(status));
    this.resets.delete(button);
    this.announcements.delete(status);

    button.removeAttribute('data-copied');
    status.textContent = '';
    status.removeAttribute('data-state');
    buttonIcon.style.setProperty('--icon', `var(--icon-${ok ? 'check' : 'copy'})`);
    if (ok) button.setAttribute('data-copied', '');
    status.setAttribute('data-state', ok ? 'copied' : 'error');

    const message = this.uniqueMessage(ok ? copy.copied : copy.copyFailed);
    this.announcements.set(
      status,
      this.schedule(100, () => {
        status.textContent = message;
      }),
    );
    this.resets.set(
      button,
      this.schedule(ok ? COPIED_MS : FAILED_MS, () => {
        button.removeAttribute('data-copied');
        buttonIcon.style.setProperty('--icon', 'var(--icon-copy)');
        status.textContent = '';
        status.removeAttribute('data-state');
      }),
    );
  }

  /** VoiceOver skips a message identical to the previous one from the same region. */
  private uniqueMessage(message: string): string {
    if (message === this.lastMessage) return `${message}\u00A0`;
    this.lastMessage = message;
    return message;
  }

  /** Selects the visible code so it can be copied by hand when the Clipboard API fails. */
  private selectText(code: HTMLElement): void {
    try {
      const doc = this.ownerDocument;
      const range = doc.createRange();
      range.selectNodeContents(code);
      const selection = doc.defaultView?.getSelection?.() ?? null;
      if (!selection) return;
      selection.removeAllRanges();
      selection.addRange(range);
    } catch {
      // Selecting is a fallback for a fallback; never break the button over it.
    }
  }

  private schedule(ms: number, run: () => void): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      run();
    }, ms);
    this.timers.add(timer);
    return timer;
  }

  private cancel(timer: ReturnType<typeof setTimeout> | undefined): void {
    if (timer === undefined) return;
    clearTimeout(timer);
    this.timers.delete(timer);
  }

  /** The shell sets the title; this page owns its own description while it is mounted. */
  private applyDescription(description: string): void {
    const node = this.ownerDocument.head.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!node) return;
    this.meta = { node, content: node.getAttribute('content') };
    node.setAttribute('content', description);
  }

  private restoreDescription(): void {
    if (!this.meta) return;
    if (this.meta.content === null) this.meta.node.removeAttribute('content');
    else this.meta.node.setAttribute('content', this.meta.content);
    this.meta = null;
  }
}
