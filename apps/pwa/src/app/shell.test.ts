import { BARCODES } from '@al-tiro/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { esMX } from '../i18n/es-MX';
import { defineElements } from '../ui';
import { EventBus } from './event-bus';
import { startShell } from './shell';
import { testServices } from './test-support';

defineElements();

describe('App shell', () => {
  beforeEach(() => {
    history.replaceState(null, '', '/');
    document.body.innerHTML = '<main id="app"></main>';
  });

  it('mounts the router into the root and creates the toast region', async () => {
    const root = document.getElementById('app') as HTMLElement;
    const shell = startShell({ root, strings: esMX, services: testServices().services, features: [] });
    await shell.ready;
    // With no screens registered, `/` is simply an address nothing claims.
    expect(root.querySelector('.app-view [data-shell-message="not-found"]')).not.toBeNull();
    expect(document.querySelector('at-toast-region')).toBe(shell.toasts);
    // The shell owns one app menu (#155), next to the toast region.
    expect(document.querySelector('body > at-bottom-sheet dialog.app-menu')).not.toBeNull();
    shell.stop();
    expect(document.querySelector('at-bottom-sheet')).toBeNull();
  });

  it('says when the connection drops and comes back, and marks the document', async () => {
    const { services, connectivity } = testServices(true);
    const shell = startShell({
      root: document.getElementById('app') as HTMLElement,
      strings: esMX,
      services,
      features: [],
    });
    const show = vi.spyOn(shell.toasts, 'show');
    const events: boolean[] = [];
    services.bus.on('connectivity-changed', ({ online }) => events.push(online));

    connectivity.set(false);
    expect(document.documentElement.dataset['connectivity']).toBe('offline');
    expect(show).toHaveBeenLastCalledWith(
      esMX.shell.connectivity.offline,
      expect.objectContaining({ tone: 'info' }),
    );
    connectivity.set(true);
    expect(document.documentElement.dataset['connectivity']).toBe('online');
    expect(show).toHaveBeenLastCalledWith(
      esMX.shell.connectivity.online,
      expect.objectContaining({ tone: 'success' }),
    );
    expect(events).toEqual([false, true]);
    shell.stop();
  });

  it('sends offline scans when back online and tells the shopper and the screens', async () => {
    const { services, connectivity, api } = testServices(false);
    const session = await api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    services.session.save(session.value);
    const id = session.value.sessionId;
    await services.scans.scan(id, BARCODES.ean13);
    await services.scans.scan(id, BARCODES.ean8);

    const shell = startShell({
      root: document.getElementById('app') as HTMLElement,
      strings: esMX,
      services,
      features: [],
    });
    const show = vi.spyOn(shell.toasts, 'show');
    const carts: number[] = [];
    const rejected: string[] = [];
    services.bus.on('cart-changed', ({ cart }) => carts.push(cart.itemCount));
    services.bus.on('scan-rejected', ({ code }) => rejected.push(code));

    connectivity.set(true);
    await vi.waitFor(() => expect(carts).toEqual([1]));
    expect(rejected).toEqual(['product-not-found']);
    // The rejection is announced, not only emitted on the bus (it used to disappear silently).
    expect(show).toHaveBeenCalledWith(
      esMX.shell.scanQueue.rejected(1),
      expect.objectContaining({ tone: 'danger' }),
    );
    expect(services.session.load()?.cart.itemCount).toBe(1);
    expect(show).toHaveBeenCalledWith(esMX.shell.scanQueue.synced(1), { tone: 'success' });
    expect(esMX.shell.scanQueue.synced(3)).toBe('Agregamos 3 productos que escaneaste sin conexión');
    shell.stop();
  });

  it('announces an ended visit when sending offline scans and forgets the dead visit', async () => {
    const { services, connectivity, api } = testServices(false);
    const session = await api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    const id = session.value.sessionId;
    services.session.save(session.value, 'demo');
    await services.scans.scan(id, BARCODES.ean13);
    await services.scans.scan(id, BARCODES.ean8);
    // The visit expired while the scans waited; the first flush learns it.
    vi.spyOn(api, 'scanItem').mockResolvedValue({ ok: false, error: 'session-expired', status: 410 });

    const shell = startShell({
      root: document.getElementById('app') as HTMLElement,
      strings: esMX,
      services,
      features: [],
    });
    const show = vi.spyOn(shell.toasts, 'show');
    const ended: string[] = [];
    services.bus.on('session-ended', ({ sessionId }) => ended.push(sessionId));

    connectivity.set(true);

    await vi.waitFor(() => expect(ended).toEqual([id]));
    expect(show).toHaveBeenCalledWith(esMX.shell.scanQueue.sessionEnded(2), { tone: 'danger' });
    // A dead visit is not kept as the current one: the next entry starts fresh.
    expect(services.session.load()).toBeNull();
    expect(services.scans.pending()).toBe(0);
    shell.stop();
  });

  it('replaces the app with the last-resort screen when an unexpected error escapes', async () => {
    const root = document.getElementById('app') as HTMLElement;
    const shell = startShell({ root, strings: esMX, services: testServices().services, features: [] });
    await shell.ready;

    window.dispatchEvent(new ErrorEvent('error', { error: new Error('boom') }));

    expect(root.querySelector('at-error-state h1')?.textContent).toBe(esMX.errorSystem.lastResort.title);
    expect(document.title).toBe(`${esMX.errorSystem.lastResort.title} · Al Tiro`);
    expect(document.activeElement).toBe(root.querySelector('at-error-state h1'));

    // stop() detaches the boundary: the same error later changes nothing.
    shell.stop();
    root.replaceChildren();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('after stop') }));
    expect(root.querySelector('at-error-state')).toBeNull();
  });
});

describe('EventBus', () => {
  it('delivers typed events until unsubscribed', () => {
    const bus = new EventBus();
    const seen: boolean[] = [];
    const off = bus.on('install-availability-changed', ({ available }) => seen.push(available));
    bus.emit('install-availability-changed', { available: true });
    off();
    bus.emit('install-availability-changed', { available: false });
    expect(seen).toEqual([true]);
  });
});
