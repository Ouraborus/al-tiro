import type { AccountRoleDto, LandingVideoDto } from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { compileRoute } from '../../app/route-pattern';
import { roleHome } from '../../app/roles';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import { DEMO_ACCOUNTS, DEMO_ACCOUNTS_OPEN_HREF, DEMO_PASSWORD } from '../../app/demo-accounts';
import { landingFeature } from './index';
import { LandingView } from './landing-view';

defineElements();
if (!customElements.get('at-landing')) customElements.define('at-landing', LandingView);

const VIDEO: LandingVideoDto = {
  title: 'Al Tiro en tres minutos',
  src: '/media/landing/al-tiro.mp4',
  poster: '/media/landing/al-tiro.jpg',
  captions: '/media/landing/al-tiro.es.vtt',
};

const copy = esMX.landing;

const mount = (options: { videos?: readonly LandingVideoDto[]; role?: AccountRoleDto | null } = {}) => {
  const { services } = testServices(true, 'prompt', null, {
    landingVideos: options.videos ?? [],
  });
  if (options.role) {
    services.merchantSession.save({
      token: 'session-token',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      merchant: {
        id: 'account-1',
        name: 'Cuenta',
        email: 'cuenta@ejemplo.mx',
        role: options.role,
        storeId: null,
      },
    });
  }
  const view = document.createElement('at-landing') as LandingView;
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(),
    strings: esMX,
    services,
    navigate: vi.fn(() => Promise.resolve()),
  };
  view.context = context;
  document.body.replaceChildren(view);
  return view;
};

const inicioCalls = (view: HTMLElement): HTMLAnchorElement[] =>
  [...view.querySelectorAll<HTMLAnchorElement>('a')].filter((a) => a.textContent === copy.hero.cta);

describe('landing screen (#362)', () => {
  it('is registered at / and the buyer home moved to /tiendas', async () => {
    expect(compileRoute(landingFeature.path).match('/')).toEqual({});
    expect(landingFeature.access).toBe('public');
    expect(landingFeature.title(esMX)).toBe(copy.title);
    expect(await landingFeature.load()).toBe('at-landing');
  });

  it('presents the product with a single h1 and the Inicio calls into the platform', () => {
    const view = mount();

    expect(view.querySelectorAll('h1')).toHaveLength(1);
    expect(view.querySelector('h1')?.textContent).toBe(copy.hero.title);
    expect(view.querySelector('.landing__line')?.textContent).toBe(copy.hero.line);
    expect(view.querySelector('.landing__qr-hint')?.textContent).toBe(copy.hero.qrHint);

    // Landmarks: the band's header (wordmark + way in) inside the hero, main, footer.
    expect(view.querySelector('.landing__hero header.landing__top')).not.toBeNull();
    // One main landmark per page: the shell's `<main id="app">`, never a nested one (#419).
    expect(view.querySelector('div.landing__main')).not.toBeNull();
    expect(view.querySelector('main')).toBeNull();
    expect(view.querySelector('footer.landing__footer')).not.toBeNull();

    // The hero's primary action is "Probar la demo" (#399): it opens the login with the accounts
    // visible. "Inicio" stays as the quiet second action, and "Guía de pruebas" (#418) is the
    // quiet third one that jumps to the guide on the same page. The band's top row keeps its own.
    const heroLinks = [...view.querySelectorAll<HTMLAnchorElement>('.landing__hero-copy a')];
    expect(heroLinks.map((link) => link.textContent)).toEqual([
      copy.hero.demoCta,
      copy.hero.cta,
      esMX.testGuide.heroLink,
    ]);
    expect(heroLinks[0]?.getAttribute('href')).toBe(DEMO_ACCOUNTS_OPEN_HREF);
    expect(DEMO_ACCOUNTS_OPEN_HREF).toBe('/entrar?cuentas=abiertas');
    expect(heroLinks[0]?.classList.contains('at-button--primary')).toBe(true);
    expect(heroLinks[1]?.classList.contains('at-button--ghost')).toBe(true);
    expect(heroLinks[2]?.classList.contains('landing__guide-link')).toBe(true);
    expect(heroLinks[2]?.getAttribute('href')).toBe('#pruebas');
    expect(heroLinks[2]?.dataset['router']).toBe('off');
    expect(view.querySelector('.landing__hero-actions')).not.toBeNull();

    // One intent, one label: "Inicio" in the band's top row, in the hero and at the end.
    const calls = inicioCalls(view);
    expect(calls).toHaveLength(3);
    expect(calls.map((call) => call.getAttribute('href'))).toEqual(['/entrar', '/entrar', '/entrar']);

    // The four demo accounts and the shared password are published for the judges as copy
    // buttons (#383): password first, then one email per role, in the shared order.
    const demoCopy = esMX.demoAccounts;
    // The demo card's own copy widgets; the guide's catalog has its own copy buttons (#418).
    const copyValues = [...view.querySelectorAll('.landing__demo at-copy-value')];
    expect(copyValues.map((value) => value.getAttribute('value'))).toEqual([
      DEMO_PASSWORD,
      ...DEMO_ACCOUNTS.map((account) => account.email),
    ]);
    expect(copyValues.map((value) => value.getAttribute('label'))).toEqual([
      demoCopy.copyPassword(DEMO_PASSWORD),
      ...DEMO_ACCOUNTS.map((account) => demoCopy.copyEmail(demoCopy.roles[account.role], account.email)),
    ]);
    expect(view.querySelector('.landing__demo .landing__section-title')?.textContent).toBe(demoCopy.title);
    expect(view.querySelector('.landing__demo .landing__section-lede')?.textContent).toBe(copy.demo.lede);
    expect(view.querySelector('.landing__demo-note')?.textContent).toBe(copy.demo.note);

    // The footer links to the public repository, the public MCP page and the privacy notice.
    const repo = [...view.querySelectorAll<HTMLAnchorElement>('.landing__footer-link')].find(
      (link) => link.textContent === copy.footer.repo,
    );
    expect(repo?.getAttribute('href')).toBe('https://github.com/Ouraborus/al-tiro');
    const mcp = [...view.querySelectorAll<HTMLAnchorElement>('.landing__footer-link')].find(
      (link) => link.textContent === copy.footer.mcp,
    );
    expect(mcp?.getAttribute('href')).toBe(PATHS.mcp);
    expect(view.querySelector<HTMLAnchorElement>('.landing__footer-link[href="/privacidad"]')).not.toBeNull();
  });

  it.each([
    ['buyer', '/tiendas'],
    ['seller', '/alta'],
    ['reviewer', '/staff'],
    ['admin', '/admin'],
  ] as const)('sends Inicio to the %s home when the account hint is present', (role, home) => {
    const view = mount({ role });

    expect(home).toBe(roleHome(role));
    expect(inicioCalls(view).map((call) => call.getAttribute('href'))).toEqual([home, home, home]);
    // "Probar la demo" is about the published accounts, not the role home: it always opens the
    // login with the flag, and the login itself forwards an already signed-in account (§399).
    expect(view.querySelector<HTMLAnchorElement>('.landing__hero-copy a')?.getAttribute('href')).toBe(
      DEMO_ACCOUNTS_OPEN_HREF,
    );
  });

  it('loops the paid moment as a muted, decorative clip with a poster on its stage', () => {
    const view = mount();
    const loop = view.querySelector<HTMLVideoElement>('.landing__stage video.landing__loop');
    if (!loop) throw new Error('expected the hero loop');

    expect(loop.muted).toBe(true);
    expect(loop.loop).toBe(true);
    expect(loop.hasAttribute('playsinline')).toBe(true);
    expect(loop.getAttribute('aria-hidden')).toBe('true');
    expect(loop.hasAttribute('controls')).toBe(false);
    expect(loop.getAttribute('poster')).toBe('/landing/celebrate-poster.webp');
    expect([...loop.querySelectorAll('source')].map((source) => source.getAttribute('type'))).toEqual([
      'video/webm',
      'video/mp4',
    ]);
    // The stage shows only the loop.
    expect(view.querySelector('.landing__stage img')).toBeNull();
  });

  it('never starts the loop when the system asks for reduced motion', () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('reduce'),
      media: query,
    })) as never;
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    try {
      mount();
      expect(play).not.toHaveBeenCalled();
    } finally {
      play.mockRestore();
      window.matchMedia = original;
    }
  });

  it('illustrates each step with decorative low poly art, lazily loaded', () => {
    const view = mount();
    const art = [...view.querySelectorAll<HTMLImageElement>('.landing__step-art')];

    expect(art.map((img) => img.getAttribute('src'))).toEqual([
      '/landing/scan.webp',
      '/landing/cart.webp',
      '/landing/exit.webp',
    ]);
    // The step text already says what the picture shows.
    expect(
      art.every((img) => img.alt === '' && img.loading === 'lazy' && img.width > 0 && img.height > 0),
    ).toBe(true);
    expect([...view.querySelectorAll('.landing__step-title')].map((title) => title.textContent)).toEqual(
      copy.how.steps.map((step) => step.title),
    );
  });

  it('does not render the videos section when the deployment has no media', async () => {
    const view = mount();
    await vi.waitFor(() => expect(view.querySelector('.landing__videos')).not.toBeNull());
    expect(view.querySelector('.landing__videos-section')).toBeNull();
    expect(view.querySelector('.landing__videos')?.hasAttribute('hidden')).toBe(true);
  });

  it('renders a listed video with nothing downloading before play, its poster and captions', async () => {
    const view = mount({ videos: [VIDEO] });
    await vi.waitFor(() => expect(view.querySelector('.landing__video')).not.toBeNull());

    expect(view.querySelector('.landing__videos')?.hasAttribute('hidden')).toBe(false);
    expect(view.querySelector('.landing__videos-section h2')?.textContent).toBe(copy.videos.title);

    const player = view.querySelector<HTMLVideoElement>('video.landing__video-player');
    expect(player).not.toBeNull();
    if (!player) return;
    // Nothing downloads before the person presses play except the poster.
    expect(player.getAttribute('preload')).toBe('none');
    expect(player.poster).toContain('/media/landing/al-tiro.jpg');
    // Explicit 16:9 dimensions reserve the box, so the video cannot shift the page.
    expect(player.getAttribute('width')).toBe('960');
    expect(player.getAttribute('height')).toBe('540');
    expect(player.hasAttribute('playsinline')).toBe(true);
    expect(player.querySelector('source')?.getAttribute('src')).toBe(VIDEO.src);
    expect(player.querySelector('source')?.getAttribute('type')).toBe('video/mp4');

    const track = player.querySelector('track');
    expect(track?.kind).toBe('captions');
    expect(track?.getAttribute('src')).toBe(VIDEO.captions);
    expect(track?.getAttribute('srclang')).toBe('es');
    expect(track?.hasAttribute('default')).toBe(true);

    const play = view.querySelector<HTMLButtonElement>('.landing__play');
    expect(play?.tagName).toBe('BUTTON');
    expect(play?.getAttribute('aria-label')).toBe(copy.videos.play(VIDEO.title));
    expect(view.querySelector('.landing__video-title')?.textContent).toBe(VIDEO.title);
  });

  it('writes no claim the hackathon rules cannot back', () => {
    const leaves: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') return void leaves.push(value);
      if (typeof value !== 'object' || value === null) return;
      for (const child of Object.values(value)) walk(child);
    };
    // The landing, "El mercado" (#419) and the "Guía de pruebas" section (#418) share the same
    // promise: no speed, commission, savings or "first app" claim the hackathon rules cannot back.
    walk(esMX.landing);
    walk(esMX.market);
    walk(esMX.testGuide);
    const text = leaves.join('\n');
    expect(text).not.toMatch(/instantáne|en segundos|cero comisión|primera app|ahorros?\b/i);
  });
});
