import { err, ok, type Result } from '../shared/result.js';

/**
 * The code printed in a store's entry QR: what the shopper scans or types to start a visit.
 *
 * It is spoken aloud and seen in a URL, so it is restricted to lowercase letters, digits and
 * single hyphens, 3 to 32 characters. Uniqueness is the repository's job; shape is ours.
 */
export const ENTRY_CODE_PATTERN = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;

export type EntryCodeError = 'invalid-entry-code';

export class EntryCode {
  private constructor(readonly value: string) {}

  static parse(raw: string): Result<EntryCode, EntryCodeError> {
    const value = raw.trim().toLowerCase();
    if (!ENTRY_CODE_PATTERN.test(value)) return err('invalid-entry-code');
    if (value.includes('--')) return err('invalid-entry-code');
    return ok(new EntryCode(value));
  }

  toString(): string {
    return this.value;
  }
}

/** A readable starting point for a new store's code. Uniqueness is checked by the caller. */
export function suggestEntryCode(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '');
  return slug.length >= 2 ? slug : 'tienda';
}
