import type { LandingVideoDto } from '@al-tiro/contracts';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { roleHome } from '../../app/roles';
import { createWordmark, el, icon } from '../../ui';
import { guideHeroLink, revealTestGuideOnArrival, testGuideSection } from './landing-test-guide';
import {
  DEMO_ACCOUNTS,
  DEMO_ACCOUNTS_OPEN_HREF,
  DEMO_PASSWORD,
  type DemoAccountRole,
} from '../../app/demo-accounts';
import { marketSection } from './landing-market';

type Copy = ViewContext['strings']['landing'];
type VideosCopy = Copy['videos'];

/**
 * One low poly illustration per step of "Cómo funciona", in the order the page tells the story.
 * Rendered from the video studio's models (person, QR stand, cart, exit gate) with a transparent
 * background, so each sits on its own tile colour. Decorative: the step text says the same.
 */
const STEP_ART = [
  { src: '/landing/scan.webp', width: 360, height: 320 },
  { src: '/landing/cart.webp', width: 360, height: 370 },
  { src: '/landing/exit.webp', width: 360, height: 348 },
] as const;

/** The hero loop: a shopper celebrating a paid purchase with confetti (2 s, seamless). */
const LOOP = {
  webm: '/landing/celebrate.webm',
  mp4: '/landing/celebrate.mp4',
  poster: '/landing/celebrate-poster.webp',
  width: 560,
  height: 606,
} as const;

/** One icon per demo role, so the four accounts read at a glance. */
const ROLE_ICONS: Readonly<Record<DemoAccountRole, string>> = {
  buyer: 'basket',
  seller: 'store',
  reviewer: 'shield',
  admin: 'chart-bar',
};

/**
 * Public presentation screen (`/`, #362). A visitor without a session lands here instead of the
 * login, learns what Al Tiro is, sees the project videos served from the Render disk, and reaches
 * the platform with one tap: "Probar la demo" opens the login with the four published accounts
 * visible (#399), "Inicio" keeps its role-aware way in.
 *
 * The screen is public on purpose: a signed-in account can come back to it at any time, so the
 * router never redirects it; only the "Inicio" action adapts (the role home when there is an
 * account hint, `/entrar` otherwise). The video list is optional: with no media configured the
 * section is not rendered at all.
 */
export class LandingView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private videosMount: HTMLElement | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('landing');
    this.render(context);
    revealTestGuideOnArrival();
    void this.loadVideos(context);
  }

  /** Where "Inicio" goes: the role home for a known account, the one login otherwise. */
  private accessHref(context: ViewContext): string {
    const hint = context.services.merchantSession.load();
    return hint === null ? PATHS.access : roleHome(hint.merchant.role);
  }

  private primaryAction(context: ViewContext, label: string, className: string): HTMLAnchorElement {
    const action = el('a', className, label);
    action.href = this.accessHref(context);
    return action;
  }

  private async loadVideos(context: ViewContext): Promise<void> {
    if (!this.videosMount) return;
    const result = await context.services.api.listLandingVideos();
    // A deployment without media (or a read that failed) simply keeps the section out: the screen
    // never claims a video exists, and an empty list is not an error a visitor can act on.
    if (!this.isConnected || !this.videosMount || !result.ok || result.value.length === 0) return;
    this.videosMount.hidden = false;
    this.videosMount.replaceChildren(this.videoSection(result.value, context.strings.landing.videos));
  }

  private render(context: ViewContext): void {
    const copy = context.strings.landing;
    // The shell already renders into `<main id="app">`; a second <main> here would be a nested
    // landmark (axe: landmark-main-is-top-level / landmark-no-duplicate-main, #419).
    const main = el('div', 'landing__main');
    main.append(
      this.heroSection(context),
      this.videosPlaceholder(),
      this.howSection(copy),
      this.audienceSection(copy),
      marketSection(context),
      this.demoSection(context),
      testGuideSection(context),
      this.finalSection(context),
    );
    this.replaceChildren(main, this.footer(copy));
  }

  /** Top row inside the band: the wordmark and a compact way into the platform. */
  private topBar(context: ViewContext): HTMLElement {
    const header = el('header', 'landing__top');
    const top = el('div', 'landing__top-inner');
    top.append(
      createWordmark(context.strings.app.name),
      this.primaryAction(context, context.strings.landing.hero.cta, 'landing__top-cta'),
    );
    header.append(top);
    return header;
  }

  private heroSection(context: ViewContext): HTMLElement {
    const copy = context.strings.landing.hero;
    // The monte band of every shopper screen (DESIGN.md), here as the whole first viewport.
    const section = el('section', 'at-band landing__hero');
    section.setAttribute('aria-labelledby', 'landing-hero-title');

    const text = el('div', 'landing__hero-copy');
    const title = el('h1', 'landing__title', copy.title);
    title.tabIndex = -1;
    title.id = 'landing-hero-title';
    const actions = el('div', 'landing__hero-actions');
    // #399: the judges' door first, one tap and the four accounts are on screen. "Inicio" stays
    // next to it as the quiet way in, so a shopper arriving for her own account is not slowed down.
    const demo = el('a', 'at-button at-button--primary landing__cta', copy.demoCta);
    demo.href = DEMO_ACCOUNTS_OPEN_HREF;
    actions.append(
      demo,
      this.primaryAction(
        context,
        copy.cta,
        'at-button at-button--ghost landing__cta landing__cta--secondary',
      ),
      guideHeroLink(context),
    );
    text.append(
      title,
      el('p', 'landing__line', copy.line),
      actions,
      el('p', 'landing__qr-hint', copy.qrHint),
    );

    const grid = el('div', 'landing__hero-grid');
    grid.append(text, this.stage());
    section.append(this.topBar(context), grid);
    return section;
  }

  /**
   * The paid moment: a looping low poly shopper celebrating with confetti. The loop is decorative
   * (muted, no controls, hidden from assistive tech); with reduced motion it never starts and the
   * poster (same frame, same stage colour) stays.
   */
  private stage(): HTMLElement {
    const stage = el('div', 'landing__stage');

    const loop = document.createElement('video');
    loop.className = 'landing__loop';
    loop.muted = true;
    loop.loop = true;
    loop.playsInline = true;
    loop.setAttribute('playsinline', '');
    loop.setAttribute('aria-hidden', 'true');
    loop.preload = 'auto';
    loop.setAttribute('poster', LOOP.poster);
    loop.width = LOOP.width;
    loop.height = LOOP.height;
    for (const [src, type] of [
      [LOOP.webm, 'video/webm'],
      [LOOP.mp4, 'video/mp4'],
    ] as const) {
      const source = document.createElement('source');
      source.src = src;
      source.type = type;
      loop.append(source);
    }
    this.playWhenVisible(loop);

    stage.append(loop);
    return stage;
  }

  /**
   * Plays the loop only while it is on screen and only when motion is welcome, so it costs no
   * battery below the fold and never moves for someone who asked the system for less motion.
   */
  private playWhenVisible(video: HTMLVideoElement): void {
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    const play = (): void => {
      void video.play()?.catch(() => undefined);
    };
    if (typeof IntersectionObserver !== 'function') {
      play();
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!video.isConnected) {
        observer.disconnect();
        return;
      }
      for (const entry of entries) {
        if (entry.isIntersecting) play();
        else video.pause();
      }
    });
    observer.observe(video);
  }

  /** Placeholder the videos land into; stays empty (and invisible) when the API has no media. */
  private videosPlaceholder(): HTMLElement {
    const mount = el('div', 'landing__videos');
    mount.hidden = true;
    this.videosMount = mount;
    return mount;
  }

  private videoSection(videos: readonly LandingVideoDto[], copy: VideosCopy): HTMLElement {
    const mount = el('section', 'landing__section landing__videos-section');
    mount.setAttribute('aria-labelledby', 'landing-videos-title');
    const heading = el('h2', 'landing__section-title', copy.title);
    heading.id = 'landing-videos-title';
    const list = el('div', 'landing__video-list');
    for (const video of videos) list.append(this.videoCard(video, copy));
    mount.append(heading, el('p', 'landing__section-lede', copy.lede), list);
    return mount;
  }

  private videoCard(video: LandingVideoDto, copy: VideosCopy): HTMLElement {
    const figure = el('figure', 'landing__video');
    const frame = el('div', 'landing__video-frame');
    const player = document.createElement('video');
    player.className = 'landing__video-player';
    player.controls = true;
    // Nothing downloads until the person presses play, except the poster. `loading="lazy"` is
    // progressive enhancement: browsers without it fall back to `preload="none"`.
    player.preload = 'none';
    player.setAttribute('playsinline', '');
    player.setAttribute('loading', 'lazy');
    // 16:9, so the unloaded player already reserves its space (no CLS).
    player.setAttribute('width', '960');
    player.setAttribute('height', '540');
    if (video.poster !== null) player.poster = video.poster;

    const source = document.createElement('source');
    source.src = video.src;
    source.type = video.src.endsWith('.webm') ? 'video/webm' : 'video/mp4';
    player.append(source);

    if (video.captions !== null) {
      const track = document.createElement('track');
      track.kind = 'captions';
      track.src = video.captions;
      track.srclang = 'es';
      track.label = copy.captions;
      track.default = true;
      player.append(track);
    }

    // A real button as the facade: the controls only appear once the person asks for the video.
    const play = el('button', 'landing__play');
    play.type = 'button';
    play.setAttribute('aria-label', copy.play(video.title));
    play.append(icon('caret-right'));
    play.addEventListener('click', () => {
      play.hidden = true;
      void player.play().catch(() => {
        play.hidden = false;
      });
    });
    player.addEventListener('play', () => {
      play.hidden = true;
    });

    frame.append(player, play);
    figure.append(frame, el('figcaption', 'landing__video-title', video.title));
    return figure;
  }

  private howSection(copy: Copy): HTMLElement {
    const section = el('section', 'landing__section landing__how');
    section.setAttribute('aria-labelledby', 'landing-how-title');
    const heading = el('h2', 'landing__section-title', copy.how.title);
    heading.id = 'landing-how-title';
    const list = el('ol', 'landing__steps');
    copy.how.steps.forEach((step, index) => {
      const item = el('li', 'landing__step');
      const art = STEP_ART[index];
      if (art) {
        const img = document.createElement('img');
        img.className = 'landing__step-art';
        img.src = art.src;
        img.width = art.width;
        img.height = art.height;
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        item.append(img);
      }
      const body = el('div', 'landing__step-body');
      body.append(el('h3', 'landing__step-title', step.title), el('p', 'landing__step-text', step.body));
      item.append(body);
      list.append(item);
    });
    section.append(heading, list);
    return section;
  }

  private audienceSection(copy: Copy): HTMLElement {
    const section = el('section', 'landing__section landing__audience');
    section.setAttribute('aria-labelledby', 'landing-audience-title');
    const heading = el('h2', 'landing__section-title', copy.audience.title);
    heading.id = 'landing-audience-title';
    const grid = el('div', 'landing__audience-grid');
    grid.append(
      this.audienceCard('basket', copy.audience.buyers.title, copy.audience.buyers.body),
      this.audienceCard('store', copy.audience.merchants.title, copy.audience.merchants.body),
    );
    section.append(heading, grid);
    return section;
  }

  private audienceCard(iconName: string, title: string, body: string): HTMLElement {
    const card = el('article', 'landing__audience-card');
    const badge = el('span', 'landing__audience-icon');
    badge.append(icon(iconName));
    card.append(badge, el('h3', 'landing__audience-title', title), el('p', 'landing__audience-body', body));
    return card;
  }

  private demoSection(context: ViewContext): HTMLElement {
    const copy = context.strings.landing;
    const accounts = context.strings.demoAccounts;
    const section = el('section', 'landing__section landing__demo');
    section.setAttribute('aria-labelledby', 'landing-demo-title');
    const heading = el('h2', 'landing__section-title', accounts.title);
    heading.id = 'landing-demo-title';

    const card = el('div', 'landing__demo-card');
    const password = el('p', 'landing__demo-password');
    password.append(
      el('span', 'landing__demo-label', accounts.passwordLabel),
      this.copyValue(
        DEMO_PASSWORD,
        accounts.copyPassword(DEMO_PASSWORD),
        accounts.copiedPassword,
        accounts.fallback,
      ),
    );

    const list = el('ul', 'landing__demo-list');
    for (const account of DEMO_ACCOUNTS) {
      const role = accounts.roles[account.role];
      const item = el('li', 'landing__demo-row');
      const lead = el('span', 'landing__demo-lead');
      lead.append(icon(ROLE_ICONS[account.role]));
      const body = el('span', 'landing__demo-body');
      body.append(
        el('span', 'landing__demo-role', role),
        this.copyValue(
          account.email,
          accounts.copyEmail(role, account.email),
          accounts.copiedEmail,
          accounts.fallback,
        ),
      );
      item.append(lead, body, el('span', 'landing__demo-shows', copy.demo.shows[account.role]));
      list.append(item);
    }

    card.append(password, list, el('p', 'landing__demo-note', copy.demo.note));
    section.append(heading, el('p', 'landing__section-lede', copy.demo.lede), card);
    return section;
  }

  /** The shared copy primitive, wired with this screen's labels and HACKATHON(#31) data. */
  private copyValue(value: string, label: string, copiedLabel: string, fallback: string): HTMLElement {
    const copy = document.createElement('at-copy-value');
    copy.setAttribute('value', value);
    copy.setAttribute('label', label);
    copy.setAttribute('copied-label', copiedLabel);
    copy.setAttribute('fallback-label', fallback);
    return copy;
  }

  private finalSection(context: ViewContext): HTMLElement {
    const copy = context.strings.landing.final;
    const section = el('section', 'landing__final');
    section.setAttribute('aria-labelledby', 'landing-final-title');
    const heading = el('h2', 'landing__final-title', copy.title);
    heading.id = 'landing-final-title';
    section.append(
      heading,
      this.primaryAction(context, copy.cta, 'at-button at-button--primary landing__cta'),
    );
    return section;
  }

  private footer(copy: Copy): HTMLElement {
    const footer = el('footer', 'landing__footer');
    const links = el('nav', 'landing__footer-links');
    links.setAttribute('aria-label', copy.footer.repo);
    const repo = el('a', 'landing__footer-link', copy.footer.repo);
    repo.href = 'https://github.com/Ouraborus/al-tiro';
    repo.target = '_blank';
    repo.rel = 'noopener noreferrer';
    const mcp = el('a', 'landing__footer-link', copy.footer.mcp);
    mcp.href = PATHS.mcp;
    const privacy = el('a', 'landing__footer-link', copy.footer.privacy);
    privacy.href = PATHS.privacy;
    links.append(repo, mcp, privacy);
    footer.append(el('p', 'landing__footer-made', copy.footer.madeFor), links);
    return footer;
  }
}
