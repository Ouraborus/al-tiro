import { describe, expect, it } from 'vitest';
import { staffTokenId, storeId } from '../shared/ids.js';
import { StaffToken } from './staff-token.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const HASH = 'a'.repeat(64);
const STORE = storeId('store-demo');

const issue = (overrides: Partial<Parameters<typeof StaffToken.issue>[0]> = {}) =>
  StaffToken.issue({
    id: staffTokenId('staff-token-1'),
    storeId: STORE,
    label: '  Katia mostrador  ',
    tokenHash: HASH,
    now: NOW,
    ...overrides,
  });

describe('StaffToken', () => {
  it('issues a token with a one-time label, no use yet and nothing revoked', () => {
    const token = issue();
    if (!token.ok) throw new Error(token.error);

    expect(token.value.id).toBe('staff-token-1');
    expect(token.value.storeId).toBe(STORE);
    // Whitespace is normalised like every other display label in the domain.
    expect(token.value.label).toBe('Katia mostrador');
    expect(token.value.tokenHash).toBe(HASH);
    expect(token.value.createdAt).toEqual(NOW);
    expect(token.value.lastUsedAt).toBeNull();
    expect(token.value.revokedAt).toBeNull();
    expect(token.value.isRevoked).toBe(false);
  });

  it('rejects an empty label or a hash that is not SHA-256 hex', () => {
    expect(issue({ label: '   ' })).toEqual({ ok: false, error: 'invalid-label' });
    expect(issue({ label: 'x'.repeat(81) })).toEqual({ ok: false, error: 'invalid-label' });
    expect(issue({ tokenHash: 'not-a-hash' })).toEqual({ ok: false, error: 'invalid-token-hash' });
    expect(issue({ tokenHash: HASH.toUpperCase() })).toEqual({ ok: false, error: 'invalid-token-hash' });
  });

  it('records use without touching the credential or a revocation', () => {
    const issued = issue();
    if (!issued.ok) throw new Error(issued.error);
    const usedAt = new Date('2026-12-01T12:05:00.000Z');

    const used = issued.value.recordUse(usedAt);
    expect(used.lastUsedAt).toEqual(usedAt);
    expect(used.tokenHash).toBe(HASH);
    expect(used.createdAt).toEqual(NOW);
    // Using a revoked token never removes the revocation: the caller must fail closed.
    const revoked = issued.value.revoke(new Date('2026-12-01T12:03:00.000Z'));
    expect(revoked.recordUse(usedAt).revokedAt).toEqual(new Date('2026-12-01T12:03:00.000Z'));
    expect(revoked.recordUse(usedAt).lastUsedAt).toBeNull();
  });

  it('revokes idempotently and keeps the first revocation instant', () => {
    const issued = issue();
    if (!issued.ok) throw new Error(issued.error);
    const revokedAt = new Date('2026-12-01T12:03:00.000Z');

    const revoked = issued.value.revoke(revokedAt);
    expect(revoked.isRevoked).toBe(true);
    expect(revoked.revokedAt).toEqual(revokedAt);
    expect(revoked.revoke(new Date('2026-12-01T12:09:00.000Z')).revokedAt).toEqual(revokedAt);
  });

  it('restores a persisted snapshot exactly', () => {
    const issued = issue();
    if (!issued.ok) throw new Error(issued.error);
    const snapshot = issued.value.toSnapshot();
    expect(StaffToken.restore(snapshot).toSnapshot()).toEqual(snapshot);
    expect(StaffToken.restore({ ...snapshot, lastUsedAt: NOW }).lastUsedAt).toEqual(NOW);
  });
});
