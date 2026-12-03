/**
 * Element builders shared by every view.
 *
 * Two rules, both from AGENTS.md and DESIGN.md:
 * - text goes in through `textContent`, never through an HTML string;
 * - an icon is a token drawn with a CSS mask, always decorative for assistive tech.
 *
 * `ui/` depends on nothing else in the app, so these helpers take plain values and never
 * read copy: the caller passes the string it got from `i18n/es-MX.ts`.
 */

/** Builds an element with an optional class list and text content (no HTML parsing). */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Decorative icon from the generated `--icon-*` tokens (`icons.css`). The name is the token
 * suffix, for example `'scan'` draws `--icon-scan`. Always `aria-hidden`: the label of the
 * control that holds it is what assistive tech reads.
 */
export function icon(name: string): HTMLElement {
  const node = el('span', 'at-icon');
  node.style.setProperty('--icon', `var(--icon-${name})`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/** A polite live region for status messages (visually hidden, `role="status"`). */
export function announcer(className = ''): HTMLElement {
  const node = el('p', className ? `at-visually-hidden ${className}` : 'at-visually-hidden');
  node.setAttribute('role', 'status');
  return node;
}

/** Announces `text` on a region made by `announcer`; repeats are re-announced. */
export function announce(region: HTMLElement, text: string): void {
  region.textContent = '';
  requestAnimationFrame(() => {
    region.textContent = text;
  });
}
