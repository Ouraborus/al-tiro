import { describe, expect, it } from 'vitest';
import { storeId } from '../shared/ids.js';
import { EntryCode } from './entry-code.js';
import { Store } from './store.js';

const code = EntryCode.parse('abarrotes-la-esquina');
if (!code.ok) throw new Error('fixture');

const register = (overrides: { name?: string; branch?: string | null } = {}) =>
  Store.register({
    id: storeId('store-1'),
    name: overrides.name ?? 'Abarrotes La Esquina',
    branch: overrides.branch ?? null,
    entryCode: code.value,
    paymentMode: 'demo',
    now: new Date('2026-12-01T12:00:00.000Z'),
  });

describe('Store', () => {
  it('registers a store in demo mode with its entry code', () => {
    const store = register();
    expect(store.ok).toBe(true);
    if (!store.ok) return;
    expect(store.value.toSnapshot()).toMatchObject({
      id: 'store-1',
      name: 'Abarrotes La Esquina',
      branch: null,
      entryCode: 'abarrotes-la-esquina',
      paymentMode: 'demo',
      createdAt: new Date('2026-12-01T12:00:00.000Z'),
    });
    expect(store.value.displayName).toBe('Abarrotes La Esquina');
  });

  it('normalises spacing and joins the branch for display', () => {
    const store = register({ name: '  Abarrotes   La   Esquina ', branch: '  Centro  ' });
    if (!store.ok) throw new Error('expected ok');
    expect(store.value.name).toBe('Abarrotes La Esquina');
    expect(store.value.displayName).toBe('Abarrotes La Esquina · Centro');
  });

  it('refuses names that are empty or absurdly long, and branches that are too long', () => {
    expect(register({ name: ' A ' })).toEqual({ ok: false, error: 'invalid-name' });
    expect(register({ name: 'x'.repeat(81) })).toEqual({ ok: false, error: 'invalid-name' });
    expect(register({ branch: 'x'.repeat(61) })).toEqual({ ok: false, error: 'invalid-branch' });
  });
});
