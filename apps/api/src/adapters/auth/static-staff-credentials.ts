import { createHash, timingSafeEqual } from 'node:crypto';
import type { StoreId } from '@al-tiro/domain';
import type { StaffCredentials } from '../../application/ports/staff-credentials.js';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/**
 * Staff PINs and tokens from configuration (`STAFF_PINS=store-demo:4821`,
 * `STAFF_TOKENS=store-demo:token`). PIN comparison is constant-time over fixed-length digests, and
 * every configured PIN is compared, so response time does not reveal which store matched.
 */
export class StaticStaffCredentials implements StaffCredentials {
  private readonly pins: readonly { digest: Buffer; storeId: StoreId }[];
  private readonly tokens: ReadonlyMap<StoreId, string>;

  constructor(entries: {
    readonly pins: readonly { storeId: StoreId; pin: string }[];
    readonly tokens: readonly { storeId: StoreId; token: string }[];
  }) {
    this.pins = entries.pins.map(({ storeId, pin }) => ({ digest: digest(pin), storeId }));
    this.tokens = new Map(entries.tokens.map(({ storeId, token }) => [storeId, token]));
  }

  async storeIdForPin(pin: string): Promise<StoreId | null> {
    const candidate = digest(pin);
    let match: StoreId | null = null;
    for (const entry of this.pins) {
      if (timingSafeEqual(entry.digest, candidate)) match = entry.storeId;
    }
    return match;
  }

  async tokenFor(storeId: StoreId): Promise<string | null> {
    return this.tokens.get(storeId) ?? null;
  }
}
