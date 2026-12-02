import { err, ok, type Result } from '../shared/result.js';
import type { MerchantId } from '../shared/ids.js';

/** A merchant's display name: shown in the console, never to shoppers. */
export const MIN_MERCHANT_NAME = 2;
export const MAX_MERCHANT_NAME = 80;
/** Maximum length of an email address (RFC 5321 practical limit). */
export const MAX_EMAIL_LENGTH = 254;

export type MerchantError = 'invalid-name' | 'invalid-email' | 'invalid-password';

/**
 * The password as the domain keeps it: an opaque hash and its salt, produced by the
 * `PasswordHasher` port (scrypt in production). The domain never sees the plaintext after
 * sign-up and never verifies it itself: hashing is I/O-free but platform-dependent, so it stays
 * behind a port (AGENTS.md §2).
 */
export interface MerchantPassword {
  readonly hash: string;
  readonly salt: string;
}

export interface MerchantSnapshot {
  readonly id: MerchantId;
  /** Display name, whitespace normalised. */
  readonly name: string;
  /** Normalised: trimmed and lowercase. Uniqueness is on this value. */
  readonly email: string;
  readonly password: MerchantPassword;
  readonly createdAt: Date;
}

/**
 * Emails are compared case-insensitively (two accounts cannot be `Katia@example.com` and
 * `katia@example.com`). Everything that stores or looks up an email uses this normalisation.
 */
export function normalizeMerchantEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Shape check only: deliverability is out of scope (no email infrastructure in the hackathon). */
export function isValidMerchantEmail(raw: string): boolean {
  const email = normalizeMerchantEmail(raw);
  return email.length >= 5 && email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email);
}

/** A merchant account: the principal that owns one or more stores. */
export class Merchant {
  private constructor(private readonly state: MerchantSnapshot) {}

  static restore(snapshot: MerchantSnapshot): Merchant {
    return new Merchant({ ...snapshot, email: normalizeMerchantEmail(snapshot.email) });
  }

  static register(props: {
    readonly id: MerchantId;
    readonly name: string;
    readonly email: string;
    readonly password: MerchantPassword;
    readonly now: Date;
  }): Result<Merchant, MerchantError> {
    const name = props.name.trim().replace(/\s+/g, ' ');
    if (name.length < MIN_MERCHANT_NAME || name.length > MAX_MERCHANT_NAME) return err('invalid-name');

    const email = normalizeMerchantEmail(props.email);
    if (!isValidMerchantEmail(email)) return err('invalid-email');

    if (props.password.hash.length === 0 || props.password.salt.length === 0) {
      return err('invalid-password');
    }

    return ok(
      new Merchant({
        id: props.id,
        name,
        email,
        password: { hash: props.password.hash, salt: props.password.salt },
        createdAt: props.now,
      }),
    );
  }

  get id(): MerchantId {
    return this.state.id;
  }
  get name(): string {
    return this.state.name;
  }
  get email(): string {
    return this.state.email;
  }
  /** Opaque: only a `PasswordHasher` adapter knows how to interpret it. */
  get password(): MerchantPassword {
    return this.state.password;
  }
  get createdAt(): Date {
    return this.state.createdAt;
  }

  toSnapshot(): MerchantSnapshot {
    return this.state;
  }
}
