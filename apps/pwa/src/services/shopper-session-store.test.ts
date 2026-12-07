import { describe, expect, it } from 'vitest';
import { ShopperSessionStore } from './shopper-session-store';
import { MemoryStore } from './storage/key-value-store';

const cart = { id: 'cart-1', status: 'open' as const, lines: [], itemCount: 0, totalCentavos: 0 };
const session = {
  sessionId: 'abcdefghijklmnopqrstuv',
  expiresAt: '2026-12-01T13:30:00.000Z',
  store: { id: 'store-demo', name: 'Súper Al Tiro Demo', paymentMode: 'demo' as const },
  cart,
};

describe('ShopperSessionStore', () => {
  it('keeps the visit and the last known cart across reloads', () => {
    const store = new MemoryStore();
    const sessions = new ShopperSessionStore(store, () => new Date('2026-12-01T12:00:00Z'));
    sessions.save(session);
    sessions.saveCart({ ...cart, itemCount: 2, totalCentavos: 5_300 });
    expect(new ShopperSessionStore(store, () => new Date('2026-12-01T12:05:00Z')).load()?.cart).toMatchObject(
      {
        itemCount: 2,
      },
    );
  });

  it('drops expired or unreadable sessions', () => {
    const store = new MemoryStore();
    new ShopperSessionStore(store).save(session);
    expect(new ShopperSessionStore(store, () => new Date('2026-12-01T14:00:00Z')).load()).toBeNull();
    expect(store.read('session')).toBeNull();

    store.write('session', { sessionId: 1 });
    expect(new ShopperSessionStore(store).load()).toBeNull();
  });

  it('ignores a cart when there is no session', () => {
    const store = new MemoryStore();
    new ShopperSessionStore(store).saveCart(cart);
    expect(store.read('session')).toBeNull();
  });
});

describe('ShopperSessionStore entry code', () => {
  it('remembers which store QR started the active visit', () => {
    const store = new MemoryStore();
    const now = () => new Date('2026-12-01T12:00:00Z');
    const sessions = new ShopperSessionStore(store, now);
    expect(sessions.entryCode()).toBeNull();
    sessions.save(session, 'demo');
    expect(sessions.entryCode()).toBe('demo');
    sessions.saveCart(cart); // keeps the code
    expect(sessions.entryCode()).toBe('demo');
    store.write('session-entry', 42);
    expect(sessions.entryCode()).toBeNull();
    sessions.clear();
    expect(store.read('session-entry')).toBeNull();
  });
});

describe('ShopperSessionStore payment hint', () => {
  it('scopes the payment-requested hint to the active visit and clears it with the session', () => {
    const store = new MemoryStore();
    const sessions = new ShopperSessionStore(store, () => new Date('2026-12-01T12:00:00Z'));
    sessions.save(session, 'demo');
    expect(sessions.hasPaymentRequested()).toBe(false);
    sessions.markPaymentRequested();
    expect(sessions.hasPaymentRequested()).toBe(true);
    // A different visit does not inherit the hint.
    sessions.save({ ...session, sessionId: 'zyxwvutsrqponmlkjihgfe' }, 'katia');
    expect(sessions.hasPaymentRequested()).toBe(false);
    sessions.markPaymentRequested();
    sessions.clear();
    expect(store.read('session-payment')).toBeNull();
  });
});
