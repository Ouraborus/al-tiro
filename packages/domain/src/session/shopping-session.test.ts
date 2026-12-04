import { DEMO_STORE } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { sessionId } from '../shared/ids.js';
import { DEFAULT_SESSION_TTL_MS, ShoppingSession } from './shopping-session.js';

const now = new Date('2026-12-01T12:00:00.000Z');
const start = (ttlMs?: number) =>
  ShoppingSession.start({ id: sessionId('s-1'), storeId: DEMO_STORE, now, ...(ttlMs ? { ttlMs } : {}) });

describe('ShoppingSession', () => {
  it('starts active for the default TTL', () => {
    const session = start();
    expect(session.status).toBe('active');
    expect(session.expiresAt.getTime() - now.getTime()).toBe(DEFAULT_SESSION_TTL_MS);
  });

  it('is active until it expires', () => {
    const session = start(1_000);
    expect(session.isActiveAt(new Date(now.getTime() + 999))).toBe(true);
    expect(session.isActiveAt(new Date(now.getTime() + 1_000))).toBe(false);
  });

  it('completes or is abandoned only once', () => {
    const completed = start().complete();
    expect(completed.ok && completed.value.status).toBe('completed');
    if (completed.ok) {
      expect(completed.value.complete()).toEqual({ ok: false, error: 'session-not-active' });
      expect(completed.value.abandon()).toEqual({ ok: false, error: 'session-not-active' });
      expect(completed.value.isActiveAt(now)).toBe(false);
    }
    const abandoned = start().abandon();
    expect(abandoned.ok && abandoned.value.status).toBe('abandoned');
  });
});

describe('write versions (#175)', () => {
  it('bumps on a completed session and keeps the version through restore', () => {
    const session = ShoppingSession.start({
      id: sessionId('s-version'),
      storeId: DEMO_STORE,
      now: new Date('2026-12-01T12:00:00.000Z'),
    });
    expect(session.version).toBe(0);
    const completed = session.complete();
    if (!completed.ok) throw new Error('setup');
    expect(completed.value.version).toBe(1);
    expect(ShoppingSession.restore(completed.value.toSnapshot()).version).toBe(1);
  });
});
