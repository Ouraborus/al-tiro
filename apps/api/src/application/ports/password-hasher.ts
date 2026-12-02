import type { MerchantPassword } from '@al-tiro/domain';

/**
 * Port: derives and verifies merchant password hashes.
 *
 * The domain never sees a plaintext password after sign-up; the hashing algorithm
 * (scrypt in production, with a per-account salt) is an adapter detail so it can be swapped or
 * faked in tests. Contract, verified for every adapter
 * (`apps/api/test/adapters/crypto/password-hasher.test.ts`):
 * - `hash` never returns the plaintext and gives a different salt/hash on every call.
 * - `verify` returns true only for the password that produced the stored hash.
 * - A malformed or truncated stored hash answers `false`; it never throws.
 */
export interface PasswordHasher {
  hash(password: string): Promise<MerchantPassword>;
  verify(password: string, stored: MerchantPassword): Promise<boolean>;
}
