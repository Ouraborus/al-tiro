/**
 * Service worker logic, written against the few platform interfaces it needs so it can be unit
 * tested without a browser (the real scope is passed in by `service-worker.ts`).
 *
 * Strategy:
 * - Install: precache the app shell (HTML, JS, CSS, fonts, icons, manifest) under a versioned
 *   cache. The list and version are generated at build time (see `vite.config.ts`).
 * - Activate: delete caches of older versions and take control of open pages.
 * - Navigations: network first, so a deploy is picked up at once; offline (or no answer within
 *   a few seconds) falls back to the cached `index.html` and the client router takes over.
 * - Static files: cache first. Hashed build files that are not precached (the WebAssembly
 *   barcode reader) are kept after their first download.
 * - API (`/v1/`) and health checks: never touched. Live data and payments must not come from a
 *   cache; the app keeps its own copy of the cart for offline viewing.
 * - Landing media (`/media/`, #362): never touched either. The browser asks for video in byte
 *   ranges while seeking; going through the worker can break that (notably Safari on iPhone) and a
 *   video must never fill the cache.
 * - A new version waits until every tab is closed (no `skipWaiting` by default), so a shopper in
 *   the middle of paying never has the app swapped under them.
 */

export interface PrecacheManifest {
  readonly version: string;
  readonly urls: readonly string[];
}

export interface CacheLike {
  addAll(requests: string[]): Promise<void>;
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
}

export interface CacheStorageLike {
  open(name: string): Promise<CacheLike>;
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
}

export interface ExtendableEventLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface FetchEventLike extends ExtendableEventLike {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}

export interface MessageEventLike {
  readonly data: unknown;
}

export interface WorkerScopeLike {
  readonly caches: CacheStorageLike;
  readonly location: { readonly origin: string };
  readonly clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  fetch(request: Request): Promise<Response>;
  addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEventLike) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEventLike) => void): void;
  addEventListener(type: 'message', listener: (event: MessageEventLike) => void): void;
}

export interface WorkerOptions {
  readonly manifest: PrecacheManifest;
  /** Served for navigations when the network is unavailable. */
  readonly navigationFallback?: string;
  /** Path prefixes the worker never handles. */
  readonly passThrough?: readonly string[];
  /** How long a navigation may wait for the network before using the cache. */
  readonly navigationTimeoutMs?: number;
}

export const CACHE_PREFIX = 'al-tiro-shell-';
export const SKIP_WAITING = 'skip-waiting';

export function createWorkerHandlers(scope: WorkerScopeLike, options: WorkerOptions) {
  const cacheName = `${CACHE_PREFIX}${options.manifest.version}`;
  const fallback = options.navigationFallback ?? '/index.html';
  const passThrough = options.passThrough ?? ['/v1/', '/health', '/media/'];
  const timeoutMs = options.navigationTimeoutMs ?? 4_000;

  const install = async () => {
    const cache = await scope.caches.open(cacheName);
    await cache.addAll([...options.manifest.urls]);
  };

  const activate = async () => {
    const names = await scope.caches.keys();
    await Promise.all(
      names.filter((n) => n.startsWith(CACHE_PREFIX) && n !== cacheName).map((n) => scope.caches.delete(n)),
    );
    await scope.clients.claim();
  };

  const cached = async (request: Request | string) => (await scope.caches.open(cacheName)).match(request);

  const respond = async (request: Request): Promise<Response> => {
    if (request.mode === 'navigate') {
      try {
        return await withTimeout(scope.fetch(request), timeoutMs);
      } catch {
        return (await cached(fallback)) ?? Response.error();
      }
    }
    const { pathname } = new URL(request.url);
    const hit = await cached(pathname);
    if (hit) return hit;
    const response = await scope.fetch(request);
    // File names under /assets/ carry a content hash: safe to keep for good.
    if (response.ok && pathname.startsWith('/assets/')) {
      const copy = response.clone();
      void scope.caches.open(cacheName).then((cache) => cache.put(pathname, copy));
    }
    return response;
  };

  /** Whether this worker answers the request at all (otherwise the browser does as usual). */
  const handles = (request: Request): boolean => {
    if (request.method !== 'GET') return false;
    const url = new URL(request.url);
    if (url.origin !== scope.location.origin) return false;
    // Video is fetched in byte ranges (seeking, Safari on iPhone) and never cached (#362).
    if (/\.(mp4|webm)$/i.test(url.pathname)) return false;
    return !passThrough.some((prefix) => url.pathname.startsWith(prefix));
  };

  return {
    cacheName,
    install,
    activate,
    handles,
    respond,
    message(data: unknown) {
      if (data === SKIP_WAITING) void scope.skipWaiting();
    },
  };
}

/** Wires the handlers to the worker's events. */
export function startWorker(scope: WorkerScopeLike, options: WorkerOptions): void {
  const handlers = createWorkerHandlers(scope, options);
  scope.addEventListener('install', (event) => event.waitUntil(handlers.install()));
  scope.addEventListener('activate', (event) => event.waitUntil(handlers.activate()));
  scope.addEventListener('fetch', (event) => {
    if (handlers.handles(event.request)) event.respondWith(handlers.respond(event.request));
  });
  scope.addEventListener('message', (event) => handlers.message(event.data));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
