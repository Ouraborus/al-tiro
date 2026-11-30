import { createHash, timingSafeEqual } from 'node:crypto';
import type { StoreId } from '@al-tiro/domain';
import type { StaffAuthenticator, StaffIdentity } from '../../application/ports/staff-authenticator.js';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/**
 * Staff tokens configured per store (`STAFF_TOKENS=store-demo:token`). Interim until staff
 * sign-in (#19). Comparison is constant-time over fixed-length digests.
 */
export class StaticStaffAuthenticator implements StaffAuthenticator {
  private readonly entries: readonly { digest: Buffer; storeId: StoreId }[];

  constructor(tokens: readonly { token: string; storeId: StoreId }[]) {
    this.entries = tokens.map(({ token, storeId }) => ({ digest: digest(token), storeId }));
  }

  async authenticate(credential: string): Promise<StaffIdentity | null> {
    const candidate = digest(credential);
    let match: StoreId | null = null;
    for (const entry of this.entries) {
      if (timingSafeEqual(entry.digest, candidate)) match = entry.storeId;
    }
    return match ? { storeId: match } : null;
  }
}
