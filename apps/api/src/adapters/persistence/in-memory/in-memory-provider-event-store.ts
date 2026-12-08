import type {
  ProviderEventClaimResult,
  ProviderEventIdentity,
  ProviderEventStore,
} from '../../../application/ports/provider-event-store.js';

interface ClaimRow {
  status: 'processing' | 'completed';
  /** `null` once completed: a finished delivery has no lease to expire. */
  expiresAt: Date | null;
}

const keyOf = (identity: ProviderEventIdentity): string =>
  `${identity.storeId}|${identity.provider}|${identity.eventId}`;

/**
 * In-memory `ProviderEventStore` (tests, `ADAPTERS=fake` without a database file). It keeps exactly
 * the same claim lifecycle as the SQLite adapter, including clock-driven expiry through the `now`
 * argument (never `Date.now`); the shared contract suite proves it.
 *
 * Two in-memory instances do not share state, which mirrors two processes with their own memory:
 * cross-process dedupe only holds when they share a database.
 */
export class InMemoryProviderEventStore implements ProviderEventStore {
  private readonly events = new Map<string, ClaimRow>();

  async claim(identity: ProviderEventIdentity, now: Date, ttlMs: number): Promise<ProviderEventClaimResult> {
    const key = keyOf(identity);
    const current = this.events.get(key);
    if (current?.status === 'completed') return { outcome: 'duplicate', reason: 'completed' };
    if (current && current.expiresAt !== null && current.expiresAt.getTime() > now.getTime()) {
      return { outcome: 'duplicate', reason: 'in-progress' };
    }
    this.events.set(key, { status: 'processing', expiresAt: new Date(now.getTime() + ttlMs) });
    return { outcome: 'new' };
  }

  async release(identity: ProviderEventIdentity): Promise<void> {
    const key = keyOf(identity);
    // Only a claim in flight can be released: completion is final.
    if (this.events.get(key)?.status === 'processing') this.events.delete(key);
  }

  async complete(identity: ProviderEventIdentity): Promise<void> {
    const key = keyOf(identity);
    const current = this.events.get(key);
    if (current?.status === 'processing') this.events.set(key, { status: 'completed', expiresAt: null });
  }
}
