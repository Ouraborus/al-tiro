import { describe, expect, it } from 'vitest';
import { isSessionInvalid, MerchantSessionStore } from './merchant-session';
import { MemoryStore } from './storage/key-value-store';

const merchant = {
  id: 'merchant-1',
  name: 'Katia',
  email: 'katia@ejemplo.mx',
  role: 'seller' as const,
  storeId: null,
};
const session = {
  token: 'opaque-merchant-token',
  expiresAt: '2026-12-02T23:00:00.000Z',
  merchant,
};

describe('MerchantSessionStore', () => {
  it('keeps who is signed in and until when, never the token', () => {
    const store = new MemoryStore();
    new MerchantSessionStore(store, () => new Date('2026-12-02T12:00:00Z')).save(session);

    const reopened = new MerchantSessionStore(store, () => new Date('2026-12-02T22:00:00Z'));
    expect(reopened.load()).toEqual({ merchant, expiresAt: '2026-12-02T23:00:00.000Z' });

    // The credential is the API's HttpOnly cookie (ADR-0011): the raw stored JSON must not
    // contain the token, so an XSS cannot read it out of localStorage.
    const raw = JSON.stringify(store.read('merchant-session'));
    expect(raw).not.toMatch(/token|authorization|bearer/i);
    expect(JSON.parse(raw)).toEqual({ merchant, expiresAt: '2026-12-02T23:00:00.000Z' });
  });

  it('loads a session stored by the previous version, stripping its now-unused token', () => {
    const store = new MemoryStore();
    // Before ADR-0011 the store wrote the bearer token too. Those values are still on devices
    // after the deploy: the token field is ignored (the cookie is the only credential now), the
    // hint loads, and the first API call answers 401, so the merchant signs in once more.
    store.write('merchant-session', session);

    const loaded = new MerchantSessionStore(store, () => new Date('2026-12-02T22:00:00Z')).load();
    expect(loaded).toEqual({ merchant, expiresAt: '2026-12-02T23:00:00.000Z' });
    expect(loaded).not.toHaveProperty('token');
    // The stale token is dropped as soon as the hint is written again.
    new MerchantSessionStore(store).save(session);
    expect(JSON.stringify(store.read('merchant-session'))).not.toMatch(/token/i);
  });

  it('loads a hint written before roles existed as the seller the product only had', () => {
    const store = new MemoryStore();
    // ADR-0020 added `role`/`storeId` to the account contract. A device that was signed in
    // before the deploy keeps its hint instead of being signed out for a missing field.
    store.write('merchant-session', {
      merchant: { id: 'merchant-1', name: 'Katia', email: 'katia@ejemplo.mx' },
      expiresAt: '2026-12-02T23:00:00.000Z',
    });

    const loaded = new MerchantSessionStore(store, () => new Date('2026-12-02T22:00:00Z')).load();
    expect(loaded).toEqual({ merchant, expiresAt: '2026-12-02T23:00:00.000Z' });
  });

  it('drops a session that expired and forgets the stored hint', () => {
    const store = new MemoryStore();
    new MerchantSessionStore(store).save(session);

    const later = new MerchantSessionStore(store, () => new Date('2026-12-03T00:00:00Z'));
    expect(later.load()).toBeNull();
    expect(store.read('merchant-session')).toBeNull();
  });

  it('ignores a value that is not a session (older version or edited by hand)', () => {
    const store = new MemoryStore();
    store.write('merchant-session', { merchant: { id: 'merchant-1' }, expiresAt: 42 });
    expect(new MerchantSessionStore(store).load()).toBeNull();

    store.write('merchant-session', null);
    expect(new MerchantSessionStore(store).load()).toBeNull();
  });

  it('signs out by clearing the stored hint', () => {
    const store = new MemoryStore();
    const sessions = new MerchantSessionStore(store);
    sessions.save(session);

    sessions.clear();

    expect(sessions.load()).toBeNull();
    expect(store.read('merchant-session')).toBeNull();
  });
});

describe('isSessionInvalid', () => {
  it('treats a rejected or expired session as a signed-out merchant', () => {
    expect(isSessionInvalid('unauthorized')).toBe(true);
    expect(isSessionInvalid('session-expired')).toBe(true);
    expect(isSessionInvalid('network-unavailable')).toBe(false);
    expect(isSessionInvalid('store-not-found')).toBe(false);
  });
});
