import { describe, expect, it } from 'vitest';
import { errorReference } from './error-reference';

const AT = new Date('2026-12-03T17:12:44.000Z');
const CROCKFORD = /^ALT-[0-9A-HJKMNP-TV-Z]{5}$/;

describe('errorReference', () => {
  it('is a short, dictatable Crockford base32 code', () => {
    const reference = errorReference(AT, 'payment-provider-unavailable', '/pagar');
    expect(reference).toMatch(CROCKFORD);
    // Never I, L, O or U: they are confused with 1, 0 and V when read aloud.
    expect(reference.replace('ALT-', '')).not.toMatch(/[ILOU]/);
  });

  it('is deterministic for the same failure and screen', () => {
    expect(errorReference(AT, 'internal-error', '/pagar')).toBe(
      errorReference(AT, 'internal-error', '/pagar'),
    );
  });

  it('changes with the instant, the code or the screen', () => {
    const reference = errorReference(AT, 'internal-error', '/pagar');
    expect(errorReference(new Date(AT.getTime() + 1_000), 'internal-error', '/pagar')).not.toBe(reference);
    expect(errorReference(AT, 'offline', '/pagar')).not.toBe(reference);
    expect(errorReference(AT, 'internal-error', '/carrito')).not.toBe(reference);
  });

  it('works without a screen (shell failures)', () => {
    expect(errorReference(AT, 'unexpected')).toMatch(CROCKFORD);
  });
});
