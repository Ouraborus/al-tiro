import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { MerchantPassword } from '@al-tiro/domain';
import type { PasswordHasher } from '../../application/ports/password-hasher.js';

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: string,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/** scrypt cost: 16 384 iterations (2^14), the interactive-login recommendation. */
const PARAMS = { N: 16_384, r: 8, p: 1, maxmem: 128 * 1024 * 1024 } as const;
/** 64-byte derived key and a 16-byte random salt per account. */
const KEY_LENGTH = 64;
const SALT_BYTES = 16;

const HEX = /^[a-f0-9]+$/;

/**
 * scrypt password hashing (RFC 7914), the Node standard library implementation: no native
 * dependency, no third-party package, and deliberately slow enough that a leaked hash is
 * expensive to attack. Every account gets its own random salt, so identical passwords produce
 * different hashes and rainbow tables do not apply.
 *
 * Comparison is constant-time (`timingSafeEqual`) and a malformed stored credential answers
 * `false` instead of throwing: a corrupted row must not become a 500 that reveals it exists.
 */
export class ScryptPasswordHasher implements PasswordHasher {
  async hash(password: string): Promise<MerchantPassword> {
    const salt = randomBytes(SALT_BYTES).toString('hex');
    return { hash: await derive(password, salt), salt };
  }

  async verify(password: string, stored: MerchantPassword): Promise<boolean> {
    if (!HEX.test(stored.salt) || !HEX.test(stored.hash)) return false;
    const candidate = Buffer.from(await derive(password, stored.salt), 'hex');
    const expected = Buffer.from(stored.hash, 'hex');
    if (candidate.length !== expected.length) return false;
    return timingSafeEqual(candidate, expected);
  }
}

const derive = async (password: string, salt: string): Promise<string> =>
  (await scryptAsync(password, salt, KEY_LENGTH, PARAMS)).toString('hex');
