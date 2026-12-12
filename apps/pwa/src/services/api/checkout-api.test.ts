import type { CheckoutDto } from '@al-tiro/contracts';
import { BARCODES, aUnitProduct } from '@al-tiro/testing';
import { describe, expect, it, vi } from 'vitest';
import { HttpShopperApi } from './http-shopper-api';
import { InMemoryShopperApi } from './in-memory-shopper-api';
import { isSettled } from './shopper-api';

const requested: CheckoutDto = {
  id: 'checkout-1',
  status: 'requested',
  totalCentavos: 2_650,
  subtotalCentavos: 2_650,
  discounts: [],
  paymentRequest: { channel: 'push', expiresAt: '2026-12-01T12:05:00.000Z', link: null, qrPayload: null },
  receiptId: null,
  failureReason: null,
  simulated: false,
};
const paid: CheckoutDto = { ...requested, status: 'paid', receiptId: 'receipt-1' };

/** A scriptable EventSource stand-in. */
class FakeEventSource extends EventTarget {
  static last: FakeEventSource | null = null;
  closed = false;
  constructor(readonly url: string) {
    super();
    FakeEventSource.last = this;
  }
  close() {
    this.closed = true;
  }
  push(checkout: CheckoutDto | string) {
    const data =
      typeof checkout === 'string' ? checkout : JSON.stringify({ type: 'checkout.updated', checkout });
    this.dispatchEvent(new MessageEvent('checkout.updated', { data }));
  }
}

describe('HttpShopperApi checkout', () => {
  it('watches the checkout over Server-Sent Events until it is settled', () => {
    const api = new HttpShopperApi({ baseUrl: 'https://api.test', eventSource: FakeEventSource as never });
    const updates: string[] = [];
    api.watchCheckout('s1', (checkout) => updates.push(checkout.status));
    const source = FakeEventSource.last;
    expect(source?.url).toBe('https://api.test/v1/sessions/s1/checkout/events');
    source?.push(requested);
    source?.push('not json');
    source?.push(JSON.stringify({ type: 'checkout.updated', checkout: { id: 1 } }));
    source?.push({ ...paid, receiptId: null }); // paid, receipt still being issued: keep watching
    expect(source?.closed).toBe(false);
    source?.push(paid);
    expect(source?.closed).toBe(true);
    source?.push(requested); // nothing after the end
    expect(updates).toEqual(['requested', 'paid', 'paid']);
  });

  it('catches up by reading the state when the stream drops, and polls without EventSource', async () => {
    vi.useFakeTimers();
    const responses = [requested, paid];
    const fetch = vi.fn(async () => new Response(JSON.stringify(responses.shift() ?? paid), { status: 200 }));
    const streaming = new HttpShopperApi({ baseUrl: '', fetch, eventSource: FakeEventSource as never });
    const seen: string[] = [];
    const stop = streaming.watchCheckout('s1', (c) => seen.push(c.status));
    FakeEventSource.last?.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(seen).toEqual(['requested']);
    FakeEventSource.last?.dispatchEvent(new Event('open')); // reconnected: stop polling
    await vi.advanceTimersByTimeAsync(9_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    stop();

    const polling = new HttpShopperApi({ baseUrl: '', fetch, eventSource: null });
    const polled: string[] = [];
    polling.watchCheckout('s1', (c) => polled.push(c.status));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(polled).toEqual(['paid']);
    expect(fetch).toHaveBeenCalledTimes(2); // stopped once settled
    vi.useRealTimers();
  });

  it('creates and reads checkouts through the shared endpoints', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(JSON.stringify(requested), { status: 201 }),
    );
    const api = new HttpShopperApi({ baseUrl: '', fetch });
    expect(await api.createCheckout('s1', { kind: 'push', phone: '5512345678' })).toMatchObject({ ok: true });
    await api.getCheckout('s1');
    expect(fetch.mock.calls.map(([url, init]) => `${init?.method} ${String(url)}`)).toEqual([
      'POST /v1/sessions/s1/checkout',
      'GET /v1/sessions/s1/checkout',
    ]);
  });
});

describe('InMemoryShopperApi checkout', () => {
  const setup = async () => {
    const api = new InMemoryShopperApi({
      id: 'store-demo',
      name: 'Demo',
      entryCode: 'demo',
      products: [aUnitProduct()],
    });
    const session = await api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    return { api, id: session.value.sessionId };
  };

  it('locks the cart while paying, settles like the bank, and unlocks when nothing was charged', async () => {
    const { api, id } = await setup();
    expect(await api.createCheckout(id, { kind: 'push', phone: '5512345678' })).toMatchObject({
      ok: false,
      error: 'empty-cart',
    });
    await api.scanItem(id, BARCODES.ean13);
    expect(await api.getCheckout(id)).toMatchObject({ ok: false, error: 'checkout-not-found' });
    expect(await api.createCheckout(id, { kind: 'link' })).toMatchObject({
      ok: true,
      value: { status: 'requested', totalCentavos: 2_650, paymentRequest: { link: expect.any(String) } },
    });
    expect(await api.createCheckout(id, { kind: 'link' })).toMatchObject({ error: 'checkout-in-progress' });
    expect(await api.scanItem(id, BARCODES.ean13)).toMatchObject({ error: 'cart-locked' });

    const seen: string[] = [];
    api.watchCheckout(id, (c) => seen.push(c.status));
    await Promise.resolve();
    expect(api.settle(id, 'expired')).toBe(true);
    expect(api.settle(id, 'paid')).toBe(false); // already settled
    expect(seen).toEqual(['requested', 'expired']);
    expect(await api.scanItem(id, BARCODES.ean13)).toMatchObject({ ok: true });

    await api.createCheckout(id, { kind: 'push', phone: '5512345678' });
    api.settle(id, 'paid');
    const final = await api.getCheckout(id);
    expect(final.ok && isSettled(final.value) && final.value.receiptId).toBeTruthy();
  });
});
