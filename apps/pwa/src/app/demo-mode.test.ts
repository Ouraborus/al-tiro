import { beforeEach, describe, expect, it, vi } from 'vitest';
import { esMX } from '../i18n/es-MX';
import { defineElements } from '../ui';
import { createDemoNotice, merchantDemoMode, shopperDemoMode } from './demo-mode';
import type { FeatureDefinition } from './feature';
import { startShell } from './shell';
import { probeFeature, testServices } from './test-support';

defineElements();

const copy = esMX.shell.demoNotice;

const feature = (id: string, audience?: 'shopper' | 'merchant'): FeatureDefinition => ({
  ...probeFeature(id, `/${id}`, 1),
  ...(audience ? { audience } : {}),
});

const setup = async (paymentMode: 'demo' | 'live' = 'demo', withSession = true) => {
  const fixture = testServices(true, 'granted', null, { paymentMode });
  if (withSession) {
    const session = await fixture.api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    fixture.services.session.save(session.value, 'demo');
  }
  const controller = createDemoNotice({ doc: document, strings: esMX, services: fixture.services });
  document.body.append(controller.element);
  return { ...fixture, controller, notice: controller.element };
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

  it('shows the shopper copy on a shopper screen of a simulated store, from the stored session', async () => {
    const { controller, notice } = await setup('demo');
    expect(notice.hidden).toBe(true);

    controller.navigated(feature('cart', 'shopper'));
    expect(notice.hidden).toBe(false);
    expect(notice.collapsed).toBe(false);
    expect(notice.getAttribute('heading')).toBe(copy.shopper.heading);
    expect(notice.getAttribute('body')).toBe(copy.shopper.body);
    expect(notice.getAttribute('chip-label')).toBe(copy.chip);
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
    vi.useFakeTimers();
    const { controller, notice } = await setup('demo');
    const announce = vi.spyOn(notice, 'announce');
    controller.navigated(feature('scanner', 'shopper'));
    controller.navigated(feature('cart', 'shopper'));
    controller.navigated(feature('checkout', 'shopper'));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(notice.hidden).toBe(false);
  });

  it('remembers a collapse for the session and per audience', async () => {
    const { controller, notice, services } = await setup('demo');
    controller.navigated(feature('cart', 'shopper'));
    notice.querySelector<HTMLButtonElement>('.at-demo-notice__collapse')?.click();
    expect(notice.collapsed).toBe(true);
    expect(services.demoNotice.isCollapsed('shopper')).toBe(true);
    expect(services.demoNotice.isCollapsed('merchant')).toBe(false);

    // Leaving and coming back keeps the chip, quietly.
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
    notice.querySelector<HTMLButtonElement>('.at-demo-notice__chip')?.click();
    expect(services.demoNotice.isCollapsed('merchant')).toBe(false);
  });

  it('is owned by the shell, which resets it on every navigation', async () => {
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
        { ...probeFeature('cart', '/carrito', 30), audience: 'shopper' },
        probeFeature('home', '/', 0),
      ],
    });
    await shell.ready;
    const notice = document.querySelector('body > at-demo-notice');
    expect(notice).not.toBeNull();
    expect((notice as HTMLElement).hidden).toBe(false);

    await shell.router.navigate('/');
    expect((notice as HTMLElement).hidden).toBe(true);
    shell.stop();
    expect(document.querySelector('at-demo-notice')).toBeNull();
  });
});
