/**
 * A short, human-readable reference for one failure (`ALT-7K3F2`). It is what the shopper reads
 * to staff and what the merchant quotes to support, so it must be easy to dictate: five
 * characters from Crockford's base32 (no I, L, O or U, so it is never confused with 1, 0 or V),
 * uppercase, grouped after `ALT-`.
 *
 * The code is derived from the instant, the error code and the screen: the same failure produced
 * again gets the same reference while the shop is diagnosing it, and the copied diagnostics carry
 * everything needed to match a report to the logs. It is not a secret and contains no user data.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** FNV-1a over the inputs: deterministic, tiny and dependency-free. */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

export function errorReference(at: Date, code: string, route = ''): string {
  let remaining = fnv1a(`${at.toISOString()}|${code}|${route}`);
  let suffix = '';
  for (let index = 0; index < 5; index += 1) {
    suffix = ALPHABET[remaining & 31] + suffix;
    remaining = Math.floor(remaining / 32);
  }
  return `ALT-${suffix}`;
}
