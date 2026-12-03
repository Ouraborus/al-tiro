import type { CartDto } from '@al-tiro/contracts';
import { BARCODES, aUnitProduct } from '@al-tiro/testing';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryShopperApi } from './api/in-memory-shopper-api';
import { failure, type ShopperApi } from './api/shopper-api';
import { ManualConnectivity } from './connectivity';
import { ScanQueue } from './scan-queue';
import { MemoryStore } from './storage/key-value-store';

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
  const queue = new ScanQueue({ api, store, connectivity, newId: () => `scan-${++n}` });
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
});
