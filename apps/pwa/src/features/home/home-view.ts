import type { StoreDirectoryEntryDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { announce, announcer, createWordmark, el, icon } from '../../ui';
import { HomeService } from './home.service';

type Copy = ViewContext['strings']['home'];

/**
 * Landing page (`/`). The shopper is told to scan the store's entry QR; below it, the stores a
 * buyer can enter (#341), so a visitor without a QR can walk into one. Rendered once: the list
 * arrives asynchronously and is filled in, never re-rendering the heading the shell moved focus to.
 */
export class HomeView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: HomeService | null = null;
  private stores: HTMLElement | null = null;
  private storeList: HTMLUListElement | null = null;
  private empty: HTMLElement | null = null;
  private status: HTMLElement | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('home', 'at-screen');
    this.service = new HomeService(context.services);
    this.render();
    void this.load();
  }

  private async load(): Promise<void> {
    const copy = this.context?.strings.home;
    if (!this.service || !copy || !this.stores || !this.storeList || !this.empty) return;
    // The section keeps its shape while the list arrives, instead of popping in.
    this.stores.hidden = false;
    this.stores.setAttribute('aria-busy', 'true');
    this.empty.hidden = true;
    this.storeList.replaceChildren(...this.skeletonRows());
    const result = await this.service.storeDirectory();
    if (!this.isConnected || !this.context || !this.stores || !this.storeList || !this.empty) return;
    this.stores.setAttribute('aria-busy', 'false');
    this.storeList.replaceChildren();
    if (result.ok) {
      for (const store of result.stores) this.storeList.append(this.storeItem(store, copy));
      // No stores yet: say so, instead of leaving an empty section unexplained.
      this.empty.hidden = result.stores.length > 0;
      this.empty.textContent = copy.storesEmpty;
      return;
    }
    // A failed read is reported, not hidden: the shopper can retry instead of seeing nothing.
    this.storeList.append(this.storesProblem(copy));
    if (this.status) announce(this.status, copy.storesError);
  }

  /** Skeleton rows with the footprint of a store row, so nothing shifts when the list lands. */
  private skeletonRows(): HTMLElement[] {
    return [0, 1].map(() => {
      const item = el('li', 'home__store-skeleton');
      item.setAttribute('aria-hidden', 'true');
      item.append(
        el('span', 'at-skeleton home__store-skeleton-name'),
        el('span', 'at-skeleton home__store-skeleton-badge'),
      );
      return item;
    });
  }

  /** The list could not be read: say why and offer one tap to try again. */
  private storesProblem(copy: Copy): HTMLLIElement {
    const item = el('li', 'home__stores-problem');
    const retry = el('button', 'at-button at-button--secondary at-button--small');
    retry.type = 'button';
    retry.append(icon('undo'), el('span', '', copy.storesRetry));
    retry.addEventListener('click', () => void this.load());
    item.append(icon('warning'), el('p', 'home__stores-problem-body', copy.storesError), retry);
    return item;
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.home;

    // Local band: its body is the display tagline, not the screen's h1, so `createBand` does not
    // fit; the wordmark still comes from the shared builder.
    const band = el('header', 'at-band home__band');
    const top = el('div', 'at-band__top');
    top.append(
      createWordmark(context.strings.app.name),
      createMenuTrigger(context.strings, context.openMenu),
    );
    band.append(top, el('p', 'at-display', context.strings.app.tagline));

    const content = el('div', 'home__content');
    const title = el('h1', 'home__title', copy.title);
    title.tabIndex = -1;
    content.append(title, el('p', 'home__body', copy.body), this.storeDirectorySection(copy));

    // The buyer's home has no seller link: the account already has one role (ADR-0020), and the
    // menu shows the destinations that role can reach. Only the legal notice stays.
    const privacy = el('a', 'home__merchant-link home__privacy-link', copy.privacyLink);
    privacy.href = PATHS.privacy;
    content.append(privacy);

    this.replaceChildren(band, content);
  }

  private storeDirectorySection(copy: Copy): HTMLElement {
    const section = el('section', 'home__stores');
    section.setAttribute('aria-busy', 'true');
    const heading = el('h2', 'home__section-title', copy.storesTitle);
    heading.id = 'home-stores-title';
    section.setAttribute('aria-labelledby', heading.id);

    const list = el('ul', 'home__store-list');
    this.stores = section;
    this.storeList = list;
    this.empty = el('p', 'home__stores-empty');
    this.empty.hidden = true;
    this.status = announcer('home__status');
    section.append(heading, el('p', 'home__section-lede', copy.storesLede), list, this.empty, this.status);
    return section;
  }

  private storeItem(store: StoreDirectoryEntryDto, copy: Copy): HTMLLIElement {
    const live = store.paymentMode === 'live';

    const item = el('li');
    const link = el('a', 'home__store');
    link.href = PATHS.storeEntry(store.entryCode);

    const text = el('span', 'home__store-text');
    text.append(el('span', 'home__store-name', store.name));

    // A demonstration store says so; a live one names the real CoDi charge (#341).
    const badge = el('span', live ? 'at-badge at-badge--brand' : 'at-badge at-badge--waiting');
    badge.append(icon(live ? 'bank' : 'info'), live ? copy.live : copy.demonstration);
    text.append(badge);

    const trail = el('span', 'home__store-trail');
    trail.append(icon('caret-right'));
    link.append(text, trail);
    item.append(link);
    return item;
  }
}
