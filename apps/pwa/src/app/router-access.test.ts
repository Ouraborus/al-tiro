import { beforeEach, describe, expect, it } from 'vitest';
import type { AccountRoleDto } from '@al-tiro/contracts';
import { esMX } from '../i18n/es-MX';
import type { AppServices } from './composition-root';
import { defineElements } from '../ui';
import { Router } from './router';
import { probeFeature, testServices } from './test-support';

defineElements();

const FEATURES = [
  probeFeature('access', '/entrar', 1, undefined, 'public'),
  probeFeature('landing', '/', 2, undefined, 'public'),
  probeFeature('home', '/tiendas', 3, undefined, 'buyer'),
  probeFeature('seller', '/alta', 4, undefined, 'seller'),
  probeFeature('staff', '/staff', 5, undefined, ['reviewer', 'seller']),
  probeFeature('admin', '/admin', 6, undefined, 'admin'),
  probeFeature('mcp', '/mcp', 7, undefined, 'public'),
] as const;

const setup = (services: AppServices = testServices().services) => {
  const outlet = document.createElement('div');
  document.body.replaceChildren(outlet);
  const router = new Router({
    features: FEATURES,
    outlet,
    strings: esMX,
    services,
    win: window,
  });
  return { router, outlet, services };
};

/** Stores the display hint, exactly as a successful sign-in would. */
const signIn = (services: AppServices, role: AccountRoleDto, storeId: string | null = null): void => {
  services.merchantSession.save({
    token: 'session-token',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    merchant: { id: 'account-1', name: 'Cuenta', email: 'cuenta@ejemplo.mx', role, storeId },
  });
};

const current = () => `${location.pathname}${location.search}`;

describe('role routing (ADR-0020)', () => {
  beforeEach(() => history.replaceState(null, '', '/'));

  it('shows the public landing page to a visitor without a session (#362)', async () => {
    const { router, outlet } = setup();
    await router.start();

    expect(location.pathname).toBe('/');
    expect(outlet.querySelector('[data-feature="landing"]')).not.toBeNull();
    router.stop();
  });

  it('opens the public MCP route to a visitor without a session (#422)', async () => {
    history.replaceState(null, '', '/mcp');
    const { router, outlet } = setup();
    await router.start();

    expect(location.pathname).toBe('/mcp');
    expect(outlet.querySelector('[data-feature="mcp"]')).not.toBeNull();
    router.stop();
  });

  it('sends a visitor without a session from the buyer home to the one login, remembering the address', async () => {
    history.replaceState(null, '', '/tiendas');
    const { router } = setup();
    await router.start();

    expect(location.pathname).toBe('/entrar');
    // A first-time visitor never had a session: no "session ended" excuse, only the way back.
    expect(new URLSearchParams(location.search).get('motivo')).toBeNull();
    expect(new URLSearchParams(location.search).get('volver')).toBe('/tiendas');
    router.stop();
  });

  it.each([
    ['buyer', '/tiendas', 'home'],
    ['seller', '/alta', 'seller'],
    ['reviewer', '/staff', 'staff'],
    ['admin', '/admin', 'admin'],
  ] as const)('lets a %s open its own home', async (role, path, tag) => {
    const { router, outlet, services } = setup();
    signIn(services, role, role === 'reviewer' ? 'store-demo' : null);
    history.replaceState(null, '', path);
    await router.start();

    expect(location.pathname).toBe(path);
    expect(outlet.querySelector(`[data-feature="${tag}"]`)).not.toBeNull();
    router.stop();
  });

  it('lets a seller open the staff screens too (#339)', async () => {
    const { router, outlet, services } = setup();
    signIn(services, 'seller');
    history.replaceState(null, '', '/staff');
    await router.start();

    expect(location.pathname).toBe('/staff');
    expect(outlet.querySelector('[data-feature="staff"]')).not.toBeNull();
    router.stop();
  });

  it('sends a signed-in account to its own home when it opens another role screen', async () => {
    const { router, services } = setup();
    signIn(services, 'seller');
    history.replaceState(null, '', '/admin');
    await router.start();

    expect(location.pathname).toBe('/alta');
    router.stop();
  });

  it('never redirects a signed-in account away from the public landing page (#362)', async () => {
    const { router, outlet, services } = setup();
    signIn(services, 'seller');
    history.replaceState(null, '', '/');
    await router.start();

    expect(location.pathname).toBe('/');
    expect(outlet.querySelector('[data-feature="landing"]')).not.toBeNull();
    router.stop();
  });

  it.each([
    ['reviewer', '/alta', '/staff'],
    ['seller', '/admin', '/alta'],
    ['admin', '/staff', '/admin'],
    ['buyer', '/staff', '/tiendas'],
  ] as const)('sends a %s opening another role screen to its own home', async (role, path, home) => {
    const { router, services } = setup();
    signIn(services, role, role === 'reviewer' ? 'store-demo' : null);
    history.replaceState(null, '', path);
    await router.start();

    expect(location.pathname).toBe(home);
    router.stop();
  });

  it('keeps a buyer on the shopper side', async () => {
    const { router, services } = setup();
    signIn(services, 'buyer');
    history.replaceState(null, '', '/admin');
    await router.start();

    expect(location.pathname).toBe('/tiendas');
    router.stop();
  });

  it('redirects the legacy seller login address to /entrar', async () => {
    const { router } = setup();
    history.replaceState(null, '', '/alta/acceso');
    await router.start();

    expect(current()).toBe('/entrar');
    router.stop();
  });
});
