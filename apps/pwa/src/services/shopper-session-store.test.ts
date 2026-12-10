import { describe, expect, it } from 'vitest';
import { ShopperSessionStore } from './shopper-session-store';
import { MemoryStore } from './storage/key-value-store';

const cart = {
  id: 'cart-1',
  status: 'open' as const,
  lines: [],
  itemCount: 0,
  totalCentavos: 0,
  discounts: [],
  payableCentavos: 0,
};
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

  it('keeps a cart stored before the demo discount, defaulting the new fields (#330)', () => {
    const store = new MemoryStore();
    // Exactly what the previous build wrote: a cart with no `discounts` or `payableCentavos`.
    store.write('session', {
      sessionId: 'abcdefghijklmnopqrstuv',
      expiresAt: '2026-12-01T13:30:00.000Z',
      store: { id: 'store-demo', name: 'Súper Al Tiro Demo', paymentMode: 'demo' },
      cart: {
        id: 'cart-1',
        status: 'open',
        lines: [],
        itemCount: 2,
        totalCentavos: 5_300,
      },
    });

    const loaded = new ShopperSessionStore(store, () => new Date('2026-12-01T12:05:00Z')).load();
    // A deploy must not throw away the shopper's cart: the required fields get their old meaning.
    expect(loaded?.cart).toMatchObject({ totalCentavos: 5_300, discounts: [], payableCentavos: 5_300 });
  });

  it('ignores a cart when there is no session', () => {
    const store = new MemoryStore();
    new ShopperSessionStore(store).saveCart(cart);
    expect(store.read('session')).toBeNull();
  });
});

describe('ShopperSessionStore cart snapshot (#343)', () => {
  const now = () => new Date('2026-12-01T12:00:00Z');

  it('keeps the device snapshot of the open cart with its store and when it was saved', () => {
    const store = new MemoryStore();
    const sessions = new ShopperSessionStore(store, now);
    expect(sessions.cartSnapshot()).toBeNull();
    sessions.save(session, 'demo');
    sessions.saveCart({ ...cart, itemCount: 2, totalCentavos: 5_300 });

    const snapshot = new ShopperSessionStore(store, now).cartSnapshot();
    expect(snapshot).toEqual({
      storeName: 'Súper Al Tiro Demo',
      updatedAt: '2026-12-01T12:00:00.000Z',
      cart: { ...cart, itemCount: 2, totalCentavos: 5_300 },
    });
    // Storage is user-editable: an unreadable snapshot is ignored, never rendered.
    store.write('cart-snapshot', { storeName: 42, cart });
    expect(sessions.cartSnapshot()).toBeNull();
  });

  it('keeps the snapshot when the visit is still open', () => {
    const store = new MemoryStore();
    const sessions = new ShopperSessionStore(store, now);
    sessions.save(session, 'demo');
    sessions.saveCart(cart);
    sessions.markPaymentRequested();
    expect(sessions.cartSnapshot()).not.toBeNull();
  });

  it('clears the snapshot once the payment is confirmed: history belongs to "Mis compras"', () => {
    const store = new MemoryStore();
    const sessions = new ShopperSessionStore(store, now);
    sessions.save(session, 'demo');
    sessions.saveCart(cart);
    sessions.markCheckoutPaid();
    expect(sessions.cartSnapshot()).toBeNull();
    // The paid visit itself is kept: its session id is the receipt's only credential (#292).
    expect(sessions.load()?.sessionId).toBe(session.sessionId);
  });

  it('clears the snapshot on sign out, so the next person does not inherit the cart', () => {
    const store = new MemoryStore();
    const sessions = new ShopperSessionStore(store, now);
    sessions.save(session, 'demo');
    sessions.saveCart(cart);
    sessions.clear();
    expect(sessions.cartSnapshot()).toBeNull();
    expect(store.read('cart-snapshot')).toBeNull();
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

describe('ShopperSessionStore paid visit (#292)', () => {
  const at = () => new Date('2026-12-01T12:00:00Z');

  it('refuses to forget a paid visit, so the receipt stays reachable', () => {
    const store = new MemoryStore();
    const sessions = new ShopperSessionStore(store, at);
    sessions.save(session, 'demo');
    sessions.markPaymentRequested();
    sessions.markCheckoutPaid();
    expect(sessions.isPaid()).toBe(true);

    sessions.clearIfUnpaid(session.sessionId);

    expect(sessions.load()?.sessionId).toBe(session.sessionId);
    expect(store.read('session')).not.toBeNull();
  });

  it('still forgets an unpaid visit the API declares gone, without touching an earlier receipt', () => {
    const store = new MemoryStore();
    const sessions = new ShopperSessionStore(store, at);
    sessions.rememberReceipt('paid-visit', '2026-12-01T14:00:00.000Z');
    sessions.save(session, 'demo');

    sessions.clearIfUnpaid(session.sessionId);

    expect(sessions.load()).toBeNull();
    expect(store.read('session')).toBeNull();
    // The receipt of the earlier paid visit belongs to the shopper, not to this dead visit.
    expect(sessions.lastReceipt()).toEqual({
      sessionId: 'paid-visit',
      expiresAt: '2026-12-01T14:00:00.000Z',
    });
  });

  it('keeps a paid visit only while it is the stored one', () => {
    const store = new MemoryStore();
    const sessions = new ShopperSessionStore(store, at);
    sessions.save(session, 'demo');
    sessions.markCheckoutPaid();
    sessions.clearIfUnpaid('another-session');
    expect(sessions.load()?.sessionId).toBe(session.sessionId);
  });

  it('remembers the last receipt until it expires, across a new visit and an expired session', () => {
    const store = new MemoryStore();
    const sessions = new ShopperSessionStore(store, at);
    sessions.save(session, 'demo');
    sessions.markPaymentRequested();
    sessions.markCheckoutPaid();
    sessions.rememberReceipt(session.sessionId, '2026-12-01T14:00:00.000Z');
    // A new purchase starts: the old visit is gone, its receipt is not.
    sessions.save({ ...session, sessionId: 'zyxwvutsrqponmlkjihgfe' }, 'demo');
    expect(sessions.lastReceipt()).toEqual({
      sessionId: session.sessionId,
      expiresAt: '2026-12-01T14:00:00.000Z',
    });
    // Signing out leaves nothing behind for the next person on the phone.
    sessions.clear();
    expect(sessions.lastReceipt()).toBeNull();

    sessions.save(session, 'demo');
    sessions.markCheckoutPaid();
    sessions.rememberReceipt(session.sessionId, '2026-12-01T14:00:00.000Z');
    const later = new ShopperSessionStore(store, () => new Date('2026-12-01T14:00:01Z'));
    expect(later.lastReceipt()).toBeNull();
    expect(store.read('last-receipt')).toBeNull();
  });
});
