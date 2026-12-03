import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { createWordmark, el } from '../../ui';

type Copy = ViewContext['strings']['privacy'];
type Section = Copy['sections'][number];

/**
 * Privacy notice (`/privacidad`). Long-form reading, rendered once from `es-MX.ts`: one `h1` for
 * the shell to focus, one `h2` per section (each section labelled by it, so the headings double
 * as landmarks), and the contact email as a real `mailto:` link.
 */
export class PrivacyView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('privacy', 'at-screen');
    const copy = context.strings.privacy;

    // Local band: the wordmark is the link back home and the heading block is not wrapped in
    // `.at-band__body`, so `createBand` does not fit. The wordmark itself comes from the builder.
    const band = el('header', 'at-band privacy__band');
    const top = el('div', 'at-band__top');
    const wordmark = createWordmark(context.strings.app.name);
    const wordmarkLink = el('a', 'at-wordmark privacy__wordmark');
    wordmarkLink.href = PATHS.home;
    wordmarkLink.append(...wordmark.childNodes);
    top.append(wordmarkLink);
    const title = el('h1', 'privacy__title', copy.title);
    title.tabIndex = -1;
    band.append(top, title, el('p', 'at-band__lede privacy__lede', copy.lede));

    const article = el('article', 'privacy__content');
    article.append(el('p', 'privacy__version', copy.version));
    copy.sections.forEach((section, index) => article.append(this.section(section, index)));
    article.append(this.contact(copy));

    const home = el('a', 'at-button at-button--secondary at-button--block privacy__home', copy.home);
    home.href = PATHS.home;
    article.append(home);

    this.replaceChildren(band, article);
  }

  private section(section: Section, index: number): HTMLElement {
    const node = el('section', 'privacy__section');
    const heading = el('h2', 'privacy__heading', section.title);
    heading.id = `privacy-section-${index + 1}`;
    node.setAttribute('aria-labelledby', heading.id);
    node.append(heading);
    for (const paragraph of section.paragraphs) node.append(el('p', 'privacy__text', paragraph));
    if (section.items.length > 0) {
      const list = el('ul', 'privacy__list');
      for (const item of section.items) list.append(el('li', 'privacy__text', item));
      node.append(list);
    }
    return node;
  }

  private contact(copy: Copy): HTMLElement {
    const node = el('section', 'privacy__section privacy__contact');
    const heading = el('h2', 'privacy__heading', copy.contact.title);
    heading.id = 'privacy-contact';
    node.setAttribute('aria-labelledby', heading.id);
    const text = el('p', 'privacy__text', `${copy.contact.body} `);
    const mail = el('a', 'privacy__email', copy.contact.email);
    mail.href = `mailto:${copy.contact.email}`;
    text.append(mail, '.');
    node.append(heading, text);
    return node;
  }
}
