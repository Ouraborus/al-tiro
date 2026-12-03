import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IssuedStaffToken, StaffTokenSecrets } from '../../application/ports/staff-token-secrets.js';

/** 32 random bytes = 256 bits; base64url makes it URL-safe and 43 characters long. */
const TOKEN_BYTES = 32;

const digestOf = (token: string): Buffer => createHash('sha256').update(token).digest();

/**
 * Runtime staff tokens (#191): a cryptographically random bearer token, shown once, and only its
 * SHA-256 digest persisted. Lookup is by digest; comparison is constant-time over fixed-length
 * buffers, so a leaked database cannot be replayed as a token and the check does not leak how
 * much of a guess matched.
 */
export class HashedStaffTokens implements StaffTokenSecrets {
  async issue(): Promise<IssuedStaffToken> {
    const token = randomBytes(TOKEN_BYTES).toString('base64url');
    return { token, tokenHash: digestOf(token).toString('hex') };
  }

  async digest(credential: string): Promise<string> {
    return digestOf(credential).toString('hex');
  }

  async matches(tokenHash: string, credential: string): Promise<boolean> {
    const expected = Buffer.from(tokenHash, 'hex');
    const candidate = digestOf(credential);
    return expected.length === candidate.length && timingSafeEqual(expected, candidate);
  }
}
