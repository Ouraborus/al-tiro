import { describe, expect, it } from 'vitest';
import { isSessionInvalid, MerchantSessionStore } from './merchant-session';
import { MemoryStore } from './storage/key-value-store';

const session = {
  token: 'opaque-merchant-token',
  expiresAt: '2026-12-02T23:00:00.000Z',
  merchant: { id: 'merchant-1', name: 'Katia', email: 'katia@ejemplo.mx' },
};

describe('MerchantSessionStore', () => {
  it('keeps the session and its token across reloads', () => {
    const store = new MemoryStore();
    new MerchantSessionStore(store, () => new Date('2026-12-02T12:00:00Z')).save(session);

    const reopened = new MerchantSessionStore(store, () => new Date('2026-12-02T22:00:00Z'));
    expect(reopened.load()).toEqual(session);
    expect(reopened.token()).toBe('opaque-merchant-token');
  });

  it('drops a session that expired and forgets its token', () => {
    const store = new MemoryStore();
    new MerchantSessionStore(store).save(session);

    const later = new MerchantSessionStore(store, () => new Date('2026-12-03T00:00:00Z'));
    expect(later.load()).toBeNull();
    expect(later.token()).toBeNull();
    expect(store.read('merchant-session')).toBeNull();
  });

  it('ignores a value that is not a session (older version or edited by hand)', () => {
    const store = new MemoryStore();
    store.write('merchant-session', { token: 42 });

    expect(new MerchantSessionStore(store).load()).toBeNull();
  });

  it('signs out by clearing the stored session', () => {
    const store = new MemoryStore();
    const sessions = new MerchantSessionStore(store);
    sessions.save(session);

    sessions.clear();

    expect(sessions.load()).toBeNull();
    expect(store.read('merchant-session')).toBeNull();
  });
});

describe('isSessionInvalid', () => {
  it('treats a rejected or expired token as a signed-out merchant', () => {
    expect(isSessionInvalid('unauthorized')).toBe(true);
    expect(isSessionInvalid('session-expired')).toBe(true);
    expect(isSessionInvalid('network-unavailable')).toBe(false);
    expect(isSessionInvalid('store-not-found')).toBe(false);
  });
});
