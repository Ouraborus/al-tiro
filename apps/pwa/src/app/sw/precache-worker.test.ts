import { describe, expect, it, vi } from 'vitest';
import {
  CACHE_PREFIX,
  SKIP_WAITING,
  createWorkerHandlers,
  startWorker,
  type CacheLike,
  type WorkerScopeLike,
} from './precache-worker';

const ORIGIN = 'https://altiro.test';

class FakeCaches {
  readonly stores = new Map<string, Map<string, Response>>();

  async open(name: string): Promise<CacheLike> {
    const store = this.stores.get(name) ?? new Map<string, Response>();
    this.stores.set(name, store);
    return {
      addAll: async (urls) => {
        for (const url of urls) store.set(url, new Response(`cached ${url}`));
      },
      match: async (request) => {
        const key = typeof request === 'string' ? request : new URL(request.url).pathname;
        return store.get(key)?.clone();
      },
      put: async (request, response) => {
        store.set(typeof request === 'string' ? request : new URL(request.url).pathname, response);
      },
    };
  }

  async keys() {
    return [...this.stores.keys()];
  }

  async delete(name: string) {
    return this.stores.delete(name);
  }
}

const scopeWith = (fetch: WorkerScopeLike['fetch']) => {
  const caches = new FakeCaches();
  const listeners = new Map<string, (event: never) => void>();
  const scope = {
    caches,
    location: { origin: ORIGIN },
    clients: { claim: vi.fn(() => Promise.resolve()) },
    skipWaiting: vi.fn(() => Promise.resolve()),
    fetch: vi.fn(fetch),
    addEventListener: (type: string, listener: (event: never) => void) => listeners.set(type, listener),
  };
  return { scope: scope as unknown as WorkerScopeLike & typeof scope, caches, listeners };
};

const manifest = { version: 'v2', urls: ['/index.html', '/assets/main.js'] };
/** `mode: 'navigate'` cannot be passed to the Request constructor, so it is set afterwards. */
const request = (path: string, { mode, ...init }: RequestInit & { mode?: RequestMode } = {}) => {
  const req = new Request(`${ORIGIN}${path}`, init);
  if (mode) Object.defineProperty(req, 'mode', { value: mode });
  return req;
};

describe('precache service worker', () => {
  it('precaches the shell and deletes older versions on activate', async () => {
    const { scope, caches } = scopeWith(async () => new Response('net'));
    await caches.open(`${CACHE_PREFIX}v1`);
    await caches.open('someone-else');
    const worker = createWorkerHandlers(scope, { manifest });
    await worker.install();
    await worker.activate();
    expect([...caches.stores.keys()].sort()).toEqual([`${CACHE_PREFIX}v2`, 'someone-else']);
    expect([...(caches.stores.get(`${CACHE_PREFIX}v2`)?.keys() ?? [])]).toEqual(manifest.urls);
    expect(scope.clients.claim).toHaveBeenCalled();
  });

  it('never handles the API, other origins or non-GET requests', () => {
    const { scope } = scopeWith(async () => new Response('net'));
    const worker = createWorkerHandlers(scope, { manifest });
    expect(worker.handles(request('/v1/sessions/x/cart'))).toBe(false);
    expect(worker.handles(request('/health'))).toBe(false);
    // #362: videos are fetched in byte ranges straight from the network, never through the worker.
    expect(worker.handles(request('/media/landing/al-tiro.mp4'))).toBe(false);
    expect(worker.handles(request('/landing/celebrate.mp4'))).toBe(false);
    expect(worker.handles(request('/landing/celebrate.webm'))).toBe(false);
    expect(worker.handles(request('/assets/main.js', { method: 'POST' }))).toBe(false);
    expect(worker.handles(new Request('https://cdn.example/x.js'))).toBe(false);
    expect(worker.handles(request('/assets/main.js'))).toBe(true);
  });

  it('serves static files from the cache first', async () => {
    const { scope } = scopeWith(async () => new Response('net'));
    const worker = createWorkerHandlers(scope, { manifest });
    await worker.install();
    expect(await (await worker.respond(request('/assets/main.js'))).text()).toBe('cached /assets/main.js');
    expect(await (await worker.respond(request('/assets/other.js'))).text()).toBe('net');
  });

  it('keeps hashed build files that were not precached after their first download', async () => {
    const { scope, caches } = scopeWith(async () => new Response('wasm bytes'));
    const worker = createWorkerHandlers(scope, { manifest });
    await worker.install();
    await worker.respond(request('/assets/zxing_reader-abc.wasm'));
    await worker.respond(request('/other.txt'));
    await vi.waitFor(() =>
      expect(caches.stores.get(`${CACHE_PREFIX}v2`)?.has('/assets/zxing_reader-abc.wasm')).toBe(true),
    );
    expect(caches.stores.get(`${CACHE_PREFIX}v2`)?.has('/other.txt')).toBe(false);
  });

  it('loads pages from the network, and from the cached shell when offline or too slow', async () => {
    let mode: 'online' | 'offline' | 'hang' = 'online';
    const { scope } = scopeWith(() =>
      mode === 'online'
        ? Promise.resolve(new Response('fresh page'))
        : mode === 'offline'
          ? Promise.reject(new TypeError('Failed to fetch'))
          : new Promise<Response>(() => undefined),
    );
    const worker = createWorkerHandlers(scope, { manifest, navigationTimeoutMs: 20 });
    await worker.install();
    const page = () => request('/s/demo', { mode: 'navigate' });
    expect(await (await worker.respond(page())).text()).toBe('fresh page');
    mode = 'offline';
    expect(await (await worker.respond(page())).text()).toBe('cached /index.html');
    mode = 'hang';
    expect(await (await worker.respond(page())).text()).toBe('cached /index.html');
  });

  it('wires the events and only skips waiting when asked', async () => {
    const { scope, listeners } = scopeWith(async () => new Response('net'));
    startWorker(scope, { manifest });
    expect([...listeners.keys()].sort()).toEqual(['activate', 'fetch', 'install', 'message']);

    const waits: Promise<unknown>[] = [];
    listeners.get('install')?.({ waitUntil: (p: Promise<unknown>) => waits.push(p) } as never);
    await Promise.all(waits);

    const responses: Promise<Response>[] = [];
    listeners.get('fetch')?.({
      request: request('/assets/main.js'),
      respondWith: (r: Promise<Response>) => responses.push(r),
    } as never);
    listeners.get('fetch')?.({
      request: request('/v1/x'),
      respondWith: (r: Promise<Response>) => responses.push(r),
    } as never);
    expect(responses).toHaveLength(1);

    listeners.get('message')?.({ data: 'hello' } as never);
    expect(scope.skipWaiting).not.toHaveBeenCalled();
    listeners.get('message')?.({ data: SKIP_WAITING } as never);
    expect(scope.skipWaiting).toHaveBeenCalled();
  });
});
