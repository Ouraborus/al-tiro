import type { DemoStoreDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { createWordmark, el, icon } from '../../ui';
import { HomeService } from './home.service';

type Copy = ViewContext['strings']['home'];

/**
 * Landing page (`/`). The shopper is told to scan the store's entry QR; below it, the
 * demonstration stores this deployment offers, so a visitor without a QR (a judge, a reviewer)
 * can walk in. Rendered once: the list arrives asynchronously and is filled in, never re-rendering
 * the heading the shell moved focus to.
 */
export class HomeView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: HomeService | null = null;
  private stores: HTMLElement | null = null;
  private storeList: HTMLUListElement | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('home', 'at-screen');
    this.service = new HomeService(context.services);
    this.render();
    void this.load();
  }

  private async load(): Promise<void> {
    if (!this.service) return;
    const stores = await this.service.demoStores();
    const context = this.context;
    if (!this.isConnected || !context || !this.stores || !this.storeList) return;
    for (const store of stores) {
      this.storeList.append(this.storeItem(store, context.strings.home));
    }
    // Hidden until there is something to show: every deployment has fixtures, but a failed
    // read must not leave an empty heading on screen.
    this.stores.hidden = stores.length === 0;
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
    content.append(title, el('p', 'home__body', copy.body), this.demoStoresSection(copy));

    const merchant = el('a', 'home__merchant-link', copy.merchantLink);
    merchant.href = PATHS.merchantOnboarding;
    const privacy = el('a', 'home__merchant-link home__privacy-link', copy.privacyLink);
    privacy.href = PATHS.privacy;
    content.append(merchant, privacy);

    this.replaceChildren(band, content);
  }

  private demoStoresSection(copy: Copy): HTMLElement {
    const section = el('section', 'home__stores');
    section.hidden = true;
    const heading = el('h2', 'home__section-title', copy.storesTitle);
    heading.id = 'home-stores-title';
    section.setAttribute('aria-labelledby', heading.id);

    const list = el('ul', 'home__store-list');
    this.stores = section;
    this.storeList = list;
    section.append(heading, el('p', 'home__section-lede', copy.storesLede), list);
    return section;
  }

  private storeItem(store: DemoStoreDto, copy: Copy): HTMLLIElement {
    const live = store.paymentMode === 'live';

    const item = el('li');
    const link = el('a', 'home__store');
    link.href = PATHS.storeEntry(store.entryCode);

    const text = el('span', 'home__store-text');
    text.append(el('span', 'home__store-name', store.name));

    const badge = el('span', live ? 'at-badge at-badge--brand' : 'at-badge at-badge--waiting');
    badge.append(icon(live ? 'bank' : 'info'), live ? copy.live : copy.simulated);
    text.append(badge);

    const trail = el('span', 'home__store-trail');
    trail.append(icon('caret-right'));
    link.append(text, trail);
    item.append(link);
    return item;
  }
}
