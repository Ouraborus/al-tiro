import { aUnitProduct, BARCODES } from '@al-tiro/testing';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryShopperApi } from './api/in-memory-shopper-api';
import { HttpDemoBank, InMemoryDemoBank } from './demo-bank';
import { Preferences } from './preferences';
import { MemoryStore } from './storage/key-value-store';

describe('DemoBank', () => {
  it('is available only when the API runs the simulated provider', async () => {
    const health = (adapters: string) =>
      vi.fn(async () => new Response(JSON.stringify({ status: 'ok', adapters }), { status: 200 }));
    expect(await new HttpDemoBank('', health('fake')).isAvailable()).toBe(true);
    expect(await new HttpDemoBank('', health('production')).isAvailable()).toBe(false);
    const down = new HttpDemoBank(
      '',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    expect(await down.isAvailable()).toBe(false);
    expect(await down.settle('s1', 'paid')).toBe(false);

    const fetch = vi.fn(async () => new Response('{}', { status: 200 }));
    expect(await new HttpDemoBank('https://api.test', fetch).settle('s 1', 'paid')).toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      'https://api.test/v1/dev/sessions/s%201/checkout/settle',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ outcome: 'paid' }) }),
    );
  });

  it('settles in-memory payments', async () => {
    const api = new InMemoryShopperApi({
      id: 'store-demo',
      name: 'Demo',
      entryCode: 'demo',
      products: [aUnitProduct()],
    });
    const session = await api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    await api.scanItem(session.value.sessionId, BARCODES.ean13);
    await api.createCheckout(session.value.sessionId, { kind: 'push', phone: '5512345678' });
    const bank = new InMemoryDemoBank(api);
    expect(await bank.isAvailable()).toBe(true);
    expect(await bank.settle(session.value.sessionId, 'paid')).toBe(true);
    expect(await new InMemoryDemoBank(api, false).isAvailable()).toBe(false);
  });
});

describe('Preferences payment phone', () => {
  it('keeps the number only when asked, and only if valid', () => {
    const store = new MemoryStore();
    const preferences = new Preferences(store);
    expect(preferences.paymentPhone()).toBeNull();
    preferences.rememberPaymentPhone('5512345678');
    expect(preferences.paymentPhone()).toBe('5512345678');
    preferences.rememberPaymentPhone(null);
    expect(store.read('payment-phone')).toBeNull();
    store.write('payment-phone', '12');
    expect(preferences.paymentPhone()).toBeNull();
  });
});
