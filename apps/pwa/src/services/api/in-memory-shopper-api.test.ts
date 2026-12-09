import { BARCODES, aUnitProduct } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { InMemoryShopperApi } from './in-memory-shopper-api';

const milk = aUnitProduct();
const start = new Date('2026-12-01T12:00:00Z');

const apiAt = (now: () => Date = () => start) =>
  new InMemoryShopperApi(
    { id: 'store-demo', name: 'Súper Al Tiro Demo', entryCode: 'demo', products: [milk] },
    now,
  );

describe('InMemoryShopperApi', () => {
  it('runs a visit on the real domain cart', async () => {
    const api = apiAt();
    const session = await api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    expect(session.value.store.name).toBe('Súper Al Tiro Demo');

    const id = session.value.sessionId;
    expect(await api.scanItem(id, BARCODES.ean13)).toMatchObject({ ok: true, value: { itemCount: 1 } });
    expect(await api.updateQuantity(id, 'p-leche', 3)).toMatchObject({
      ok: true,
      value: { totalCentavos: 7_950 },
    });
    expect(await api.getCart(id)).toMatchObject({ ok: true, value: { itemCount: 3 } });
    expect(await api.removeItem(id, 'p-leche')).toMatchObject({ ok: true, value: { itemCount: 0 } });
  });

  it('answers with the same error codes as the real API', async () => {
    const api = apiAt();
    expect(await api.startSession('nope')).toMatchObject({
      ok: false,
      error: 'store-not-found',
      status: 404,
    });
    const session = await api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    const id = session.value.sessionId;
    expect(await api.scanItem(id, '123')).toMatchObject({ ok: false, error: 'invalid-barcode' });
    expect(await api.scanItem(id, BARCODES.ean8)).toMatchObject({ ok: false, error: 'product-not-found' });
    expect(await api.removeItem(id, 'missing')).toMatchObject({ ok: false, error: 'line-not-found' });
    expect(await api.getCart('unknown')).toMatchObject({ ok: false, error: 'session-not-found' });
  });

  it('treats a repeated scan id as the same scan (#183)', async () => {
    const api = apiAt();
    const session = await api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    const id = session.value.sessionId;
    const scanId = '2f4b54c8-7d0a-4f0e-9a1b-1c2d3e4f5a6b';

    expect(await api.scanItem(id, BARCODES.ean13, scanId)).toMatchObject({
      ok: true,
      value: { itemCount: 1 },
    });
    expect(await api.scanItem(id, BARCODES.ean13, scanId)).toMatchObject({
      ok: true,
      value: { itemCount: 1 },
    });
    // A different scan id is a genuinely new scan.
    expect(await api.scanItem(id, BARCODES.ean13, '9e8d7c6b-5a49-4382-9170-6f5e4d3c2b1a')).toMatchObject({
      ok: true,
      value: { itemCount: 2 },
    });
    // A malformed id fails like the server's contract validation.
    expect(await api.scanItem(id, BARCODES.ean13, 'not-a-uuid')).toMatchObject({
      ok: false,
      error: 'validation-failed',
    });
  });

  it('tells a paid visit it is completed instead of gone, and still serves the receipt (#292)', async () => {
    const api = apiAt();
    const session = await api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    const id = session.value.sessionId;
    await api.scanItem(id, BARCODES.ean13);
    expect(await api.createCheckout(id, { kind: 'push', phone: '5512345678' })).toMatchObject({ ok: true });
    expect(api.settle(id, 'paid')).toBe(true);

    // Same codes as the real API: a scan or an edit of a paid visit is `visit-completed` (409).
    for (const result of [
      await api.scanItem(id, BARCODES.ean8),
      await api.updateQuantity(id, 'p-leche', 2),
      await api.removeItem(id, 'p-leche'),
      await api.createCheckout(id, { kind: 'push', phone: '5512345678' }),
    ]) {
      expect(result).toMatchObject({ ok: false, error: 'visit-completed', status: 409 });
    }
    // The cart and the receipt stay readable: the paid visit is not gone.
    expect(await api.getCart(id)).toMatchObject({ ok: true, value: { status: 'locked' } });
    expect(await api.getReceipt(id)).toMatchObject({ ok: true });
  });

  it('expires sessions after 90 minutes for changes, but still shows the cart', async () => {
    let now = start;
    const api = apiAt(() => now);
    const session = await api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    now = new Date(start.getTime() + 91 * 60_000);
    expect(await api.scanItem(session.value.sessionId, BARCODES.ean13)).toMatchObject({
      error: 'session-expired',
    });
    expect(await api.getCart(session.value.sessionId)).toMatchObject({ ok: true });
  });
});
