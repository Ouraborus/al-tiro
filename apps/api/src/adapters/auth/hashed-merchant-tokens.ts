import { createHash, randomBytes } from 'node:crypto';
import type { IssuedMerchantToken, MerchantTokens } from '../../application/ports/merchant-tokens.js';

/** 32 random bytes = 256 bits; base64url makes it URL-safe and 43 characters long. */
const TOKEN_BYTES = 32;

const digest = (token: string): string => createHash('sha256').update(token).digest('hex');

/**
 * Opaque merchant sessions: a cryptographically random token the merchant holds, and only its
 * SHA-256 digest in the database. A database leak therefore cannot be replayed as a session, and
 * lookup by digest is a single indexed query.
 */
export class HashedMerchantTokens implements MerchantTokens {
  async issue(): Promise<IssuedMerchantToken> {
    const token = randomBytes(TOKEN_BYTES).toString('base64url');
    return { token, tokenHash: digest(token) };
  }

  async digest(token: string): Promise<string> {
    return digest(token);
  }
}
