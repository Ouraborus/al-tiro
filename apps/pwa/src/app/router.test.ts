import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { esMX } from '../i18n/es-MX';
import { defineElements } from '../ui';
import type { FeatureDefinition } from './feature';
import { Router } from './router';
import { probeFeature, testServices } from './test-support';

defineElements();

const setup = (
  features: readonly FeatureDefinition[] = [
    probeFeature('home', '/', 0),
    probeFeature('entry', '/s/:storeCode', 10),
    probeFeature('cart', '/carrito', 30),
  ],
  openMenu?: () => void,
  onRenderError?: (error: unknown) => void,
) => {
  const outlet = document.createElement('div');
  document.body.replaceChildren(outlet);
  const router = new Router({
    features,
    outlet,
    strings: esMX,
    services: testServices().services,
    ...(openMenu ? { openMenu } : {}),
    ...(onRenderError === undefined ? {} : { onRenderError }),
  });
  return { router, outlet };
};

describe('Router', () => {
  beforeEach(() => history.replaceState(null, '', '/'));
  afterEach(() => {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    delete document.documentElement.dataset['navDirection'];
  });

  it('mounts the screen that claims / and a not-found message elsewhere', async () => {
    const { router, outlet } = setup();
    await router.start();
    expect(outlet.querySelector('[data-feature="home"] h1')?.textContent).toBe('probe {}');
    expect(document.title).toBe('home · Al Tiro');

    await router.navigate('/nada');
    expect(outlet.querySelector('[data-shell-message="not-found"] h1')?.textContent).toBe(
      esMX.shell.notFound.title,
    );
    expect(document.title).toBe(`${esMX.shell.notFound.title} · Al Tiro`);
    router.stop();
  });

  it('mounts a feature with its params, context and title, and focuses its heading', async () => {
    const { router, outlet } = setup();
    await router.start();
    await router.navigate('/s/demo?from=qr');
    const view = outlet.querySelector('[data-feature="entry"]') as HTMLElement & {
      context: { query: URLSearchParams };
    };
    expect(view.querySelector('h1')?.textContent).toBe('probe {"storeCode":"demo"}');
    expect(view.context.query.get('from')).toBe('qr');
    expect(document.title).toBe('entry · Al Tiro');
    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(location.pathname).toBe('/s/demo');
    router.stop();
  });

  it('gives every mounted screen the shell menu opener (#155)', async () => {
    const openMenu = vi.fn();
    const { router, outlet } = setup(undefined, openMenu);
    await router.start();
    const view = outlet.querySelector('[data-feature="home"]') as HTMLElement & {
      context: { openMenu?: () => void };
    };
    expect(view.context.openMenu).toBeTypeOf('function');
    view.context.openMenu?.();
    expect(openMenu).toHaveBeenCalledTimes(1);
    router.stop();
  });

  it('handles same-origin link clicks and leaves the rest to the browser', async () => {
    const { router, outlet } = setup();
    await router.start();
    const links = document.createElement('nav');
    links.innerHTML = `<a id="in" href="/carrito"><span>Ver carrito</span></a><a id="out" href="https://example.com/">x</a><a id="new" href="/carrito" target="_blank">x</a>`;
    document.body.append(links);

    const click = (id: string, init: MouseEventInit = {}) => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
      const link = links.querySelector(`#${id}`);
      (link?.firstElementChild ?? link)?.dispatchEvent(event);
      return event;
    };

    expect(click('in').defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(outlet.querySelector('[data-feature="cart"]')).not.toBeNull());
    expect(click('out').defaultPrevented).toBe(false);
    expect(click('new').defaultPrevented).toBe(false);
    expect(click('in', { metaKey: true }).defaultPrevented).toBe(false);
    router.stop();
  });

  it('goes back through history and keeps the index for the direction', async () => {
    const { router, outlet } = setup();
    await router.start();
    await router.navigate('/s/demo');
    await router.navigate('/carrito');
    history.back();
    await vi.waitFor(() => expect(outlet.querySelector('[data-feature="entry"]')).not.toBeNull());
    expect(history.state).toEqual({ index: 1 });
    await router.navigate('/carrito', { replace: true });
    expect(history.state).toEqual({ index: 1 });
    router.stop();
  });

  it('keeps the screen mounted when only the hash changes (#418)', async () => {
    const { router, outlet } = setup();
    await router.start();
    const view = outlet.querySelector('[data-feature="home"]');
    expect(view).not.toBeNull();

    // An in-page anchor (or Back/Forward between fragments) keeps pathname and search: Chromium
    // fires popstate with a null state. Re-rendering would reset the screen and lose the jump.
    history.pushState(null, '', '/#pruebas');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await Promise.resolve();
    expect(outlet.querySelector('[data-feature="home"]')).toBe(view);
    expect(location.hash).toBe('#pruebas');

    // A real screen change after the fragment still renders.
    await router.navigate('/carrito');
    expect(outlet.querySelector('[data-feature="cart"]')).not.toBeNull();
    router.stop();
  });

  it('re-renders on a popstate that changes the query even when the path is the same', async () => {
    history.replaceState({ index: 0 }, '', '/?cuentas=abiertas');
    const { router, outlet } = setup();
    await router.start();
    const view = outlet.querySelector('[data-feature="home"]');
    history.replaceState({ index: 0 }, '', '/?cuentas=cerradas');
    window.dispatchEvent(new PopStateEvent('popstate', { state: { index: 0 } }));
    await vi.waitFor(() => expect(outlet.querySelector('[data-feature="home"]')).not.toBe(view));
    router.stop();
  });

  it('slides forward and back along the journey inside a view transition', async () => {
    const directions: (string | undefined)[] = [];
    (document as { startViewTransition?: unknown }).startViewTransition = (update: () => void) => {
      directions.push(document.documentElement.dataset['navDirection']);
      update();
      return {
        ready: Promise.resolve(),
        updateCallbackDone: Promise.resolve(),
        finished: Promise.resolve(),
      };
    };
    const { router } = setup();
    await router.start(); // first paint: no transition
    await router.navigate('/carrito');
    await router.navigate('/s/demo');
    expect(directions).toEqual(['forward', 'backward']);
    await Promise.resolve();
    expect(document.documentElement.dataset['navDirection']).toBeUndefined();
    router.stop();
  });

  it('treats an aborted view transition as expected, not as a screen failure', async () => {
    // Starting a newer transition aborts the previous one: the browser rejects `finished` with an
    // AbortError. It used to surface as an unhandled rejection; it must not reach the boundary.
    (document as { startViewTransition?: unknown }).startViewTransition = (update: () => void) => {
      update();
      const skipped = () =>
        Promise.reject(
          Object.assign(new Error('Transition was skipped. New ViewTransition started'), {
            name: 'AbortError',
          }),
        );
      return { ready: skipped(), updateCallbackDone: Promise.resolve(), finished: skipped() };
    };
    const unexpected: unknown[] = [];
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const { router, outlet } = setup(
        [probeFeature('home', '/', 0), probeFeature('cart', '/carrito', 30)],
        undefined,
        (error) => unexpected.push(error),
      );
      await router.start();
      await router.navigate('/carrito');
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(outlet.querySelector('[data-feature="cart"]')).not.toBeNull();
      expect(unexpected).toEqual([]);
      expect(unhandled).not.toHaveBeenCalled();
      router.stop();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('loads a screen once, and offers a retry when its code cannot be downloaded', async () => {
    let attempts = 0;
    const broken: FeatureDefinition = {
      id: 'broken',
      path: '/roto',
      order: 20,
      title: () => 'roto',
      load: () => {
        attempts += 1;
        return Promise.reject(new Error('offline'));
      },
    };
    const entry = probeFeature('entry2', '/s/:storeCode', 10, 'probe-entry-two');
    const load = vi.spyOn(entry, 'load');
    const { router, outlet } = setup([broken, entry]);
    await router.start();
    await router.navigate('/roto');
    expect(outlet.querySelector('[data-shell-message="load-failed"] .at-button')?.textContent).toBe(
      esMX.shell.loadFailed.action,
    );
    // The fallback still offers the app menu (#155): it is not a dead end either.
    expect(
      outlet.querySelector('[data-shell-message="load-failed"] [aria-label="Abrir el menú"]'),
    ).not.toBeNull();
    await router.navigate('/roto');
    expect(attempts).toBe(2); // a failed load is retried on the next visit
    await router.navigate('/s/a');
    await router.navigate('/s/b');
    expect(load).toHaveBeenCalledTimes(1);
    router.stop();
  });

  it('lets the latest navigation win while a screen is loading', async () => {
    let release: (tag: string) => void = () => undefined;
    const slow: FeatureDefinition = {
      ...probeFeature('slow', '/lento', 20, 'probe-slow'),
      load: () => new Promise<string>((resolve) => (release = resolve)),
    };
    const { router, outlet } = setup([slow, probeFeature('fast', '/rapido', 30, 'probe-fast')]);
    await router.start();
    const first = router.navigate('/lento');
    await router.navigate('/rapido');
    release('probe-fast');
    await first;
    expect(outlet.querySelector('[data-feature]')?.getAttribute('data-feature')).toBe('fast');
    router.stop();
  });

  it('reports a screen that throws while rendering instead of leaving a half-swapped screen', async () => {
    // A broken screen: its element throws when the router mounts it.
    if (!customElements.get('boom-view-test')) {
      customElements.define(
        'boom-view-test',
        class extends HTMLElement {
          connectedCallback(): void {
            throw new Error('boom');
          }
        },
      );
    }
    const boom: FeatureDefinition = {
      id: 'boom',
      path: '/boom',
      order: 10,
      title: () => 'boom',
      load: () => Promise.resolve('boom-view-test'),
    };
    const errors: unknown[] = [];
    const { router } = setup([boom], undefined, (error) => errors.push(error));
    await router.start();
    await router.navigate('/boom');
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe('boom');
    router.stop();
  });

  it('refuses duplicate feature ids', () => {
    expect(() => setup([probeFeature('a', '/a', 1), probeFeature('a', '/b', 2, 'probe-a2')])).toThrow(
      /Duplicate/,
    );
  });
});
