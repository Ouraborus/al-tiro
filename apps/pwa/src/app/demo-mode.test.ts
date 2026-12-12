import { beforeEach, describe, expect, it, vi } from 'vitest';
import { esMX } from '../i18n/es-MX';
import { defineElements } from '../ui';
import { createDemoNotice, merchantDemoMode, shopperDemoMode } from './demo-mode';
import { defineView, type FeatureDefinition, type FeatureView, type ViewContext } from './feature';
import { startShell } from './shell';
import { probeFeature, testServices } from './test-support';

defineElements();

const copy = esMX.shell.demoNotice;

const feature = (id: string, audience?: 'shopper' | 'merchant'): FeatureDefinition => ({
  ...probeFeature(id, `/${id}`, 1),
  ...(audience ? { audience } : {}),
});

/** Lets the controller's `MutationObserver` re-home the notice after a DOM change. */
const flushMutations = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** A screen root with the band every real screen renders, where the notice is seated. */
const mountScreen = (outlet: HTMLElement) => {
  const view = document.createElement('div');
  view.className = 'at-screen';
  const band = document.createElement('header');
  band.className = 'at-band';
  const top = document.createElement('div');
  top.className = 'at-band__top';
  const body = document.createElement('div');
  body.className = 'at-band__body';
  const heading = document.createElement('h1');
  heading.textContent = 'Pantalla';
  body.append(heading);
  band.append(top, body);
  const content = document.createElement('div');
  view.append(band, content);
  outlet.replaceChildren(view);
  return { view, band, body, content };
};

const setup = async (paymentMode: 'demo' | 'live' = 'demo', withSession = true) => {
  const fixture = testServices(true, 'granted', null, { paymentMode });
  if (withSession) {
    const session = await fixture.api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    fixture.services.session.save(session.value, 'demo');
  }
  const outlet = document.createElement('div');
  outlet.className = 'app-view';
  document.body.append(outlet);
  const controller = createDemoNotice({ doc: document, strings: esMX, services: fixture.services, outlet });
  const screen = mountScreen(outlet);
  await flushMutations();
  return {
    ...fixture,
    controller,
    notice: controller.element as HTMLElementTagNameMap['at-demo-notice'],
    outlet,
    screen,
  };
};

describe('demo-mode signal', () => {
  it('derives a shopper signal from the payment mode and a merchant one from the stores', () => {
    expect(shopperDemoMode({ paymentMode: 'demo' })).toEqual({ audience: 'shopper', simulated: true });
    expect(shopperDemoMode({ paymentMode: 'live' })).toEqual({ audience: 'shopper', simulated: false });
    expect(merchantDemoMode([{ livePaymentsAllowed: true }, { livePaymentsAllowed: false }])).toEqual({
      audience: 'merchant',
      simulated: true,
    });
    expect(merchantDemoMode([{ livePaymentsAllowed: true }])).toEqual({
      audience: 'merchant',
      simulated: false,
    });
  });
});

describe('demo-mode notice controller', () => {
  beforeEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it('seats the notice in the screen band, after its title, instead of floating over it', async () => {
    const { notice, screen } = await setup('demo');
    expect(notice.hidden).toBe(true);
    // One instance, inside the band's heading block: in flow, never positioned over the content.
    expect(notice.parentElement).toBe(screen.body);
    expect(screen.body.lastElementChild).toBe(notice);
    expect(screen.view.querySelectorAll('at-demo-notice')).toHaveLength(1);
  });

  it('seats the notice under the title of a screen that paints its own header (the camera scanner)', async () => {
    const { controller, notice, outlet } = await setup('demo');
    // The scanner does not use the shared band: it has its own top row and heading block, and the
    // notice goes inside the heading block so it stays in flow under the h1.
    const view = document.createElement('div');
    view.className = 'scanner';
    const top = document.createElement('header');
    top.className = 'scanner__top';
    const heading = document.createElement('div');
    heading.className = 'scanner__heading';
    const h1 = document.createElement('h1');
    h1.textContent = 'Escanea tus productos';
    const hint = document.createElement('p');
    hint.className = 'scanner__hint';
    hint.textContent = 'Apunta al código de barras';
    heading.append(h1, hint);
    view.append(top, heading);
    outlet.replaceChildren(view);
    await flushMutations();

    expect(notice.parentElement).toBe(heading);
    // Above the title: at 200 % text the scanner's fixed dock closes over everything below the
    // heading, so the notice must be the first thing a pointer can reach.
    expect(heading.firstElementChild).toBe(notice);
    expect(notice.nextElementSibling).toBe(h1);
    expect(hint.nextElementSibling).toBeNull();
    controller.navigated(feature('scanner', 'shopper'));
    expect(notice.hidden).toBe(false);
  });

  it('shows the shopper copy on a shopper screen of a simulated store, from the stored session', async () => {
    const { controller, notice } = await setup('demo');
    expect(notice.hidden).toBe(true);

    controller.navigated(feature('cart', 'shopper'));
    expect(notice.hidden).toBe(false);
    expect(notice.collapsed).toBe(false);
    expect(notice.getAttribute('heading')).toBe(copy.shopper.heading);
    expect(notice.getAttribute('body')).toBe(copy.shopper.body);
    expect(notice.getAttribute('strip-label')).toBe(copy.strip);
    expect(notice.getAttribute('collapse-label')).toBe(copy.collapse);
    expect(notice.getAttribute('expand-label')).toBe(copy.expand);

    // Screens without an audience (home, staff, sign-in) never show it.
    controller.navigated(feature('home'));
    expect(notice.hidden).toBe(true);
    controller.navigated(null);
    expect(notice.hidden).toBe(true);
  });

  it('stays hidden for a store that charges real money and without a session', async () => {
    const live = await setup('live');
    live.controller.navigated(feature('cart', 'shopper'));
    expect(live.notice.hidden).toBe(true);
    live.controller.destroy();

    const none = await setup('demo', false);
    none.controller.navigated(feature('store-entry', 'shopper'));
    expect(none.notice.hidden).toBe(true);
    // The store entry reports once it knows the store.
    none.services.bus.emit('demo-mode', { audience: 'shopper', simulated: true });
    expect(none.notice.hidden).toBe(false);
  });

  it('waits for a merchant screen to report its store, and ignores reports for the other side', async () => {
    const { controller, notice, services } = await setup('demo');
    controller.navigated(feature('alta', 'merchant'));
    expect(notice.hidden).toBe(true);

    services.bus.emit('demo-mode', { audience: 'shopper', simulated: true });
    expect(notice.hidden).toBe(true);

    services.bus.emit('demo-mode', { audience: 'merchant', simulated: true });
    expect(notice.hidden).toBe(false);
    expect(notice.getAttribute('heading')).toBe(copy.merchant.heading);
    expect(notice.getAttribute('body')).toBe(copy.merchant.body);

    services.bus.emit('demo-mode', { audience: 'merchant', simulated: false });
    expect(notice.hidden).toBe(true);
  });

  it('announces once when it appears, not again on every screen of the same side', async () => {
    const { controller, notice } = await setup('demo');
    vi.useFakeTimers();
    const announce = vi.spyOn(notice, 'announce');
    controller.navigated(feature('scanner', 'shopper'));
    controller.navigated(feature('cart', 'shopper'));
    controller.navigated(feature('checkout', 'shopper'));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(notice.hidden).toBe(false);
  });

  it('starts the camera scanner folded and restores the shopper choice on the next screen', async () => {
    const { controller, notice, services } = await setup('demo');
    controller.navigated(feature('store-entry', 'shopper'));
    expect(notice.collapsed).toBe(false);

    // The scanner's content is the camera: it opens the notice as the labelled strip.
    const scanner: FeatureDefinition = { ...feature('scanner', 'shopper'), demoNotice: 'collapsed' };
    controller.navigated(scanner);
    expect(notice.hidden).toBe(false);
    expect(notice.collapsed).toBe(true);

    // Opening it there is the user's choice and survives the next shopper screen.
    notice.querySelector<HTMLButtonElement>('.at-demo-notice__strip')?.click();
    expect(notice.collapsed).toBe(false);
    controller.navigated(feature('cart', 'shopper'));
    expect(notice.collapsed).toBe(false);

    // Folding it on the cart is remembered for the session; the scanner still folds first and the
    // next screen honours the user's collapse.
    notice.querySelector<HTMLButtonElement>('.at-demo-notice__collapse')?.click();
    expect(services.demoNotice.isCollapsed('shopper')).toBe(true);
    controller.navigated(scanner);
    expect(notice.collapsed).toBe(true);
    controller.navigated(feature('cart', 'shopper'));
    expect(notice.collapsed).toBe(true);
  });

  it('remembers a collapse for the session and per audience', async () => {
    const { controller, notice, services } = await setup('demo');
    controller.navigated(feature('cart', 'shopper'));
    notice.querySelector<HTMLButtonElement>('.at-demo-notice__collapse')?.click();
    expect(notice.collapsed).toBe(true);
    expect(services.demoNotice.isCollapsed('shopper')).toBe(true);
    expect(services.demoNotice.isCollapsed('merchant')).toBe(false);

    // Leaving and coming back keeps the strip, quietly.
    const announce = vi.spyOn(notice, 'announce');
    controller.navigated(feature('home'));
    controller.navigated(feature('cart', 'shopper'));
    expect(notice.hidden).toBe(false);
    expect(notice.collapsed).toBe(true);
    expect(announce).not.toHaveBeenCalled();

    // The merchant side has its own choice.
    controller.navigated(feature('alta', 'merchant'));
    services.bus.emit('demo-mode', { audience: 'merchant', simulated: true });
    expect(notice.collapsed).toBe(false);

    notice.querySelector<HTMLButtonElement>('.at-demo-notice__collapse')?.click();
    notice.querySelector<HTMLButtonElement>('.at-demo-notice__strip')?.click();
    expect(services.demoNotice.isCollapsed('merchant')).toBe(false);
  });

  it('is owned by the shell, stays in the band when the screen re-renders and leaves on stop', async () => {
    /** A screen that replaces all of its children, like checkout and the merchant screens. */
    class BandScreen extends HTMLElement implements FeatureView {
      context: ViewContext | null = null;
      connectedCallback(): void {
        this.render();
      }
      render(): void {
        this.className = 'at-screen';
        const band = document.createElement('header');
        band.className = 'at-band';
        const top = document.createElement('div');
        top.className = 'at-band__top';
        const body = document.createElement('div');
        body.className = 'at-band__body';
        const heading = document.createElement('h1');
        heading.textContent = 'carrito';
        body.append(heading);
        band.append(top, body);
        this.replaceChildren(band, document.createElement('div'));
      }
    }

    history.replaceState(null, '', '/carrito');
    document.body.innerHTML = '<main id="app"></main>';
    const { services, api } = testServices(true, 'granted', null, { paymentMode: 'demo' });
    const session = await api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    services.session.save(session.value, 'demo');
    const shell = startShell({
      root: document.getElementById('app') as HTMLElement,
      strings: esMX,
      services,
      features: [
        {
          ...probeFeature('cart', '/carrito', 30),
          audience: 'shopper',
          load: () => Promise.resolve(defineView('demo-band-screen', class extends BandScreen {})),
        },
        probeFeature('home', '/', 0),
      ],
    });
    await shell.ready;

    const view = document.querySelector('.at-screen') as BandScreen;
    const notice = document.querySelector('at-demo-notice') as HTMLElementTagNameMap['at-demo-notice'];
    const firstBody = view.querySelector('.at-band__body');
    expect(notice).not.toBeNull();
    expect(notice.hidden).toBe(false);
    expect(notice.parentElement).toBe(firstBody);

    // A full re-render builds a new band; the shell re-homes the same notice in it.
    const announce = vi.spyOn(notice, 'announce');
    view.render();
    await flushMutations();
    const secondBody = view.querySelector('.at-band__body');
    expect(secondBody).not.toBe(firstBody);
    expect(document.querySelectorAll('at-demo-notice')).toHaveLength(1);
    expect(notice.parentElement).toBe(secondBody);
    expect(announce).not.toHaveBeenCalled();

    await shell.router.navigate('/');
    expect(notice.hidden).toBe(true);
    shell.stop();
    expect(document.querySelector('at-demo-notice')).toBeNull();
  });
});
