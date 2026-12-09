import type { CartDto } from '@al-tiro/contracts';
import { BARCODES, aUnitProduct } from '@al-tiro/testing';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryShopperApi } from './api/in-memory-shopper-api';
import { failure, type ShopperApi } from './api/shopper-api';
import { ManualConnectivity } from './connectivity';
import { ScanQueue } from './scan-queue';
import { MemoryStore } from './storage/key-value-store';

/** A deterministic UUID v4, the format the scan idempotency key must have (#183). */
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const setup = async (online = true) => {
  const api = new InMemoryShopperApi({
    id: 'store-demo',
    name: 'Demo',
    entryCode: 'demo',
    products: [aUnitProduct()],
  });
  const session = await api.startSession('demo');
  if (!session.ok) throw new Error(session.error);
  const connectivity = new ManualConnectivity(online);
  const store = new MemoryStore();
  let n = 0;
  const queue = new ScanQueue({ api, store, connectivity, newId: () => uuid(++n) });
  return { api, queue, connectivity, store, sessionId: session.value.sessionId };
};

describe('ScanQueue', () => {
  it('sends scans straight to the API when online', async () => {
    const { queue, sessionId } = await setup();
    expect(await queue.scan(sessionId, BARCODES.ean13)).toMatchObject({
      status: 'added',
      cart: { itemCount: 1 },
    });
    expect(await queue.scan(sessionId, BARCODES.ean8)).toEqual({
      status: 'rejected',
      rejection: { code: 'product-not-found', requestId: null, retryAfterSeconds: null },
    });
    expect(queue.pending()).toBe(0);
  });

  it('keeps scans on the device while offline and sends them in order when back online', async () => {
    const { queue, connectivity, sessionId, store } = await setup(false);
    expect(await queue.scan(sessionId, BARCODES.ean13)).toEqual({ status: 'queued', pending: 1 });
    expect(await queue.scan(sessionId, BARCODES.ean8)).toEqual({ status: 'queued', pending: 2 });
    expect(await queue.scan(sessionId, BARCODES.ean13)).toEqual({ status: 'queued', pending: 3 });
    expect(store.read('scan-queue')).toHaveLength(3);

    const reports: unknown[] = [];
    queue.start((report) => reports.push(report));
    connectivity.set(true);
    await vi.waitFor(() => expect(reports).toHaveLength(1));
    expect(reports[0]).toMatchObject({
      synced: 2,
      rejected: [{ barcode: BARCODES.ean8, code: 'product-not-found' }],
      cart: { itemCount: 2 },
      remaining: 0,
    });
    expect(store.read('scan-queue')).toBeNull();
  });

  it('queues a scan whose request failed in transit, and new scans wait behind it', async () => {
    const { api, queue, store, sessionId } = await setup();
    const flaky: ShopperApi = Object.assign(Object.create(api) as ShopperApi, {
      scanItem: vi.fn(async () => failure<CartDto>('network-unavailable', 0)),
    });
    const flakyQueue = new ScanQueue({ api: flaky, store, connectivity: new ManualConnectivity(true) });
    expect(await flakyQueue.scan(sessionId, BARCODES.ean13)).toEqual({ status: 'queued', pending: 1 });
    expect(await flakyQueue.scan(sessionId, BARCODES.ean13)).toEqual({ status: 'queued', pending: 2 });
    // The connection is still bad: nothing is lost.
    expect(await flakyQueue.flush()).toMatchObject({ synced: 0, remaining: 2 });
    // The real API works again.
    expect(await queue.flush()).toMatchObject({ synced: 2, cart: { itemCount: 2 }, remaining: 0 });
  });

  it('shares one run between concurrent flushes and survives corrupted storage', async () => {
    const { queue, store, sessionId } = await setup();
    store.write('scan-queue', [
      { id: 'x' },
      'junk',
      { id: 'ok', sessionId, barcode: BARCODES.ean13, queuedAt: '' },
    ]);
    expect(queue.pending()).toBe(1);
    const [a, b] = [queue.flush(), queue.flush()];
    expect(a).toBe(b);
    expect(await a).toMatchObject({ synced: 1 });
  });

  it('discards the waiting scans of a finished session', async () => {
    const { queue, sessionId } = await setup(false);
    await queue.scan(sessionId, BARCODES.ean13);
    await queue.scan('other-session', BARCODES.ean13);
    queue.discard(sessionId);
    expect(queue.pending(sessionId)).toBe(0);
    expect(queue.pending()).toBe(1);
  });

  it('forgets every queued scan when the account signs out (#195)', async () => {
    const { queue, sessionId, store } = await setup(false);
    await queue.scan(sessionId, BARCODES.ean13);
    await queue.scan('another-visit', BARCODES.ean8);
    expect(queue.pending()).toBe(2);

    queue.clear();

    expect(queue.pending()).toBe(0);
    // Nothing is left on the device for the next person on a shared phone.
    expect(store.read('scan-queue')).toBeNull();
  });

  it('drops the whole queue and reports the end when the API says the visit is gone', async () => {
    const { api, queue, store, sessionId } = await setup(false);
    await queue.scan(sessionId, BARCODES.ean13);
    await queue.scan(sessionId, BARCODES.ean8);
    const ended: string[] = [];
    // The session expired while the phone was offline: the first flush call learns it.
    const expired: ShopperApi = Object.assign(Object.create(api) as ShopperApi, {
      scanItem: vi.fn(async () => failure<CartDto>('session-expired', 410)),
    });
    const flushing = new ScanQueue({
      api: expired,
      store,
      connectivity: new ManualConnectivity(true),
      onSessionEnded: (id) => ended.push(id),
    });

    const report = await flushing.flush();

    expect(report.ended).toEqual([{ sessionId, code: 'session-expired', discarded: 2 }]);
    expect(report.rejected.map((scan) => scan.code)).toEqual(['session-expired']);
    // Nothing is retried against the dead session, and the app hears which visit died.
    expect(flushing.pending()).toBe(0);
    expect(ended).toEqual([sessionId]);
  });

  it('drops the queue when a direct scan finds the session gone', async () => {
    const { api, store } = await setup();
    const ended: string[] = [];
    const gone: ShopperApi = Object.assign(Object.create(api) as ShopperApi, {
      scanItem: vi.fn(async () => failure<CartDto>('session-not-found', 404)),
    });
    const queue = new ScanQueue({
      api: gone,
      store,
      connectivity: new ManualConnectivity(true),
      onSessionEnded: (id) => ended.push(id),
    });

    const outcome = await queue.scan('dead-session', BARCODES.ean13);

    expect(outcome).toMatchObject({ status: 'rejected', rejection: { code: 'session-not-found' } });
    expect(queue.pending()).toBe(0);
    expect(ended).toEqual(['dead-session']);
  });

  it('keeps the scan id across a lost response and a reload, so the retry applies once (#183)', async () => {
    const { api, sessionId, store } = await setup();
    const sent: (string | undefined)[] = [];
    let loseResponse = true;
    // The server applies the scan but the response never reaches the device.
    const lossy: ShopperApi = Object.assign(Object.create(api) as ShopperApi, {
      scanItem: vi.fn(async (id: string, barcode: string, scanId?: string) => {
        sent.push(scanId);
        const result = await api.scanItem(id, barcode, scanId);
        if (loseResponse) {
          loseResponse = false;
          return failure<CartDto>('network-unavailable', 0);
        }
        return result;
      }),
    });
    let after = 100;
    const queue = new ScanQueue({
      api: lossy,
      store,
      connectivity: new ManualConnectivity(true),
      newId: () => uuid(++after),
    });

    expect(await queue.scan(sessionId, BARCODES.ean13)).toEqual({ status: 'queued', pending: 1 });
    const queued = store.read('scan-queue') as { id: string }[];
    expect(queued).toHaveLength(1);
    // Generated when the shopper scanned, not when the request was sent.
    expect(queued[0]?.id).toBe(sent[0]);
    expect(queued[0]?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    // A reload builds a new queue over the same storage; the pending id comes back with it.
    const reloaded = new ScanQueue({
      api: lossy,
      store,
      connectivity: new ManualConnectivity(true),
    });
    expect(await reloaded.flush()).toMatchObject({ synced: 1, cart: { itemCount: 1 }, remaining: 0 });
    expect(sent).toEqual([queued[0]?.id, queued[0]?.id]);
    const cart = await api.getCart(sessionId);
    expect(cart.ok && cart.value.itemCount).toBe(1);
  });

  it('persists the scan before the request leaves, so a reload during it retries it (#183)', async () => {
    const { api, store, sessionId } = await setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let started!: () => void;
    const inFlight = new Promise<void>((resolve) => (started = resolve));
    const sent: (string | undefined)[] = [];
    const gated: ShopperApi = Object.assign(Object.create(api) as ShopperApi, {
      scanItem: vi.fn(async (id: string, barcode: string, scanId?: string) => {
        sent.push(scanId);
        started();
        await gate;
        return api.scanItem(id, barcode, scanId);
      }),
    });
    const scanId = uuid(700);
    const queue = new ScanQueue({
      api: gated,
      store,
      connectivity: new ManualConnectivity(true),
      newId: () => scanId,
    });

    const pending = queue.scan(sessionId, BARCODES.ean13);
    await inFlight;
    // A reload at this instant finds the pending scan with the id the request carried.
    expect((store.read('scan-queue') as { id: string }[])[0]?.id).toBe(scanId);
    expect(sent).toEqual([scanId]);

    release();
    expect(await pending).toMatchObject({ status: 'added', cart: { itemCount: 1 } });
    expect(store.read('scan-queue')).toBeNull();
  });

  it('adds two units when two scans of the same barcode have different ids (#183)', async () => {
    const { queue, sessionId } = await setup();
    expect(await queue.scan(sessionId, BARCODES.ean13)).toMatchObject({
      status: 'added',
      cart: { itemCount: 1 },
    });
    expect(await queue.scan(sessionId, BARCODES.ean13)).toMatchObject({
      status: 'added',
      cart: { itemCount: 2 },
    });
  });

  it('gives a scan queued before #183 a valid id before retrying it (#183)', async () => {
    const { api, store, sessionId } = await setup();
    store.write('scan-queue', [{ id: 'legacy-1', sessionId, barcode: BARCODES.ean13, queuedAt: '' }]);
    const sent: (string | undefined)[] = [];
    const recording: ShopperApi = Object.assign(Object.create(api) as ShopperApi, {
      scanItem: (id: string, barcode: string, scanId?: string) => {
        sent.push(scanId);
        return api.scanItem(id, barcode, scanId);
      },
    });
    const queue = new ScanQueue({
      api: recording,
      store,
      connectivity: new ManualConnectivity(true),
      newId: () => uuid(900),
    });

    expect(await queue.flush()).toMatchObject({ synced: 1, cart: { itemCount: 1 }, remaining: 0 });
    expect(sent[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(store.read('scan-queue')).toBeNull();
  });
});

describe('ScanQueue on a paid visit (#292)', () => {
  /** A visit the bank already settled: the API answers scans with `visit-completed`. */
  const paidVisit = async () => {
    const api = new InMemoryShopperApi({
      id: 'store-demo',
      name: 'Demo',
      entryCode: 'demo',
      products: [aUnitProduct()],
    });
    const session = await api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    const store = new MemoryStore();
    const sessionId = session.value.sessionId;
    const payments: string[] = [];
    const queue = new ScanQueue({
      api: Object.assign(Object.create(api) as ShopperApi, {
        scanItem: vi.fn(async (id: string) => {
          payments.push(id);
          return failure<CartDto>('visit-completed', 409);
        }),
      }),
      store,
      connectivity: new ManualConnectivity(true),
      onSessionEnded: (id) => payments.push(`ended:${id}`),
    });
    return { queue, store, sessionId, payments };
  };

  it('drops the paid visit queue without telling the app the session is gone', async () => {
    const { queue, sessionId, payments } = await paidVisit();

    const outcome = await queue.scan(sessionId, BARCODES.ean13);

    expect(outcome).toMatchObject({ status: 'rejected', rejection: { code: 'visit-completed' } });
    expect(payments).not.toContain(`ended:${sessionId}`);
    expect(queue.pending()).toBe(0);
  });

  it('does not report a paid visit as ended when a queued scan is flushed', async () => {
    const { queue, sessionId, store, payments } = await paidVisit();
    store.write('scan-queue', [
      { id: uuid(1), sessionId, barcode: BARCODES.ean13, queuedAt: '' },
      { id: uuid(2), sessionId, barcode: BARCODES.ean8, queuedAt: '' },
    ]);

    const report = await queue.flush();

    expect(report.ended).toEqual([]);
    expect(report.rejected).toEqual([]);
    expect(report.remaining).toBe(0);
    expect(payments).not.toContain(`ended:${sessionId}`);
  });
});
