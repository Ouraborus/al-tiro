import { err, ok, type Result } from '../shared/result.js';
import type { MerchantId, StoreId } from '../shared/ids.js';
import { isAccountRole, type AccountRole } from './account-role.js';

/** An account's display name: shown in the console and in greetings, never to other shoppers. */
export const MIN_MERCHANT_NAME = 2;
export const MAX_MERCHANT_NAME = 80;
/** Maximum length of an email address (RFC 5321 practical limit). */
export const MAX_EMAIL_LENGTH = 254;

export type MerchantError =
  'invalid-name' | 'invalid-email' | 'invalid-password' | 'invalid-role' | 'invalid-employer';

/** The single role an account is created with (ADR-0020); `seller` is the historical default. */
const DEFAULT_ROLE: AccountRole = 'seller';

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
  /**
   * `null` for a merchant created through an external identity (Google, ADR-0012): the provider
   * owns the credential and recovery, so there is no password to store. Password accounts keep
   * the opaque `{ hash, salt }` exactly as before, and older snapshots restore unchanged.
   */
  readonly password: MerchantPassword | null;
  /**
   * What this account is in the app (ADR-0020). Optional so accounts stored before roles existed
   * restore as `seller`, the only account type the product had.
   */
  readonly role?: AccountRole;
  /**
   * Retired (#336): assignments live in `reviewer_store_assignments`, so this field is kept only
   * so `Merchant.restore` can read a legacy reviewer row while the migration copies it. New
   * accounts never carry one and nothing authorizes on it.
   */
  readonly storeId?: StoreId | null;
  /**
   * The seller who created a reviewer (#336). Required for a reviewer created now; `null` only
   * for legacy rows (the seeded demonstration reviewer and the retired `OPERATOR_REVIEWERS`
   * accounts) whose owner cannot be recovered.
   */
  readonly employerId?: MerchantId | null;
  /**
   * When the seller removed the reviewer (#336). A disabled account cannot sign in and no
   * authenticator returns it.
   */
  readonly disabledAt?: Date | null;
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

/**
 * A platform account: the principal that signs in and holds one role (ADR-0020).
 *
 * The class keeps its historical name because every existing account, store, session and Google
 * identity is already keyed by it; the role is what generalizes it from "a store owner" to
 * "a person using Al Tiro". Sellers own stores (`Store.merchantId`); a reviewer is staff of the
 * seller who created it (`employerId`) and verifies receipts in the stores assigned to it
 * (`reviewer_store_assignments`, #336); buyers and admins own no store.
 *
 * An account is created either with email + password (ADR-0008) or through a verified external
 * identity such as Google (ADR-0012). The password is therefore optional: a passwordless
 * account can only sign in through its external identity, and email + password sign-in answers
 * the same `invalid-credentials` as a wrong password, with the same dummy-hash timing.
 */
export class Merchant {
  private constructor(private readonly state: MerchantSnapshot) {}

  static restore(snapshot: MerchantSnapshot): Merchant {
    // Accounts stored before roles existed were all sellers; an unknown stored value is
    // treated the same way instead of granting a role the database never granted.
    const role = isAccountRole(snapshot.role) ? snapshot.role : DEFAULT_ROLE;
    const isReviewer = role === 'reviewer';
    return new Merchant({
      ...snapshot,
      email: normalizeMerchantEmail(snapshot.email),
      role,
      // Only a reviewer keeps the legacy store id (the migration copies it) and the reviewer
      // fields. A value on any other role is dropped: it was never a permission (#336).
      storeId: isReviewer ? (snapshot.storeId ?? null) : null,
      employerId: isReviewer ? (snapshot.employerId ?? null) : null,
      // A removed reviewer and a locked platform admin stay disabled after a restore (#336, #359).
      disabledAt: isReviewer || role === 'admin' ? (snapshot.disabledAt ?? null) : null,
    });
  }

  static register(props: {
    readonly id: MerchantId;
    readonly name: string;
    readonly email: string;
    /** `null` for an account created by an external identity (no password to store). */
    readonly password: MerchantPassword | null;
    /** Defaults to `seller`, the account every pre-role caller created. */
    readonly role?: AccountRole;
    /**
     * The seller who employs a new reviewer (#336). Required for `reviewer`, ignored for every
     * other role.
     */
    readonly employerId?: MerchantId | null;
    readonly now: Date;
  }): Result<Merchant, MerchantError> {
    const name = props.name.trim().replace(/\s+/g, ' ');
    if (name.length < MIN_MERCHANT_NAME || name.length > MAX_MERCHANT_NAME) return err('invalid-name');

    const email = normalizeMerchantEmail(props.email);
    if (!isValidMerchantEmail(email)) return err('invalid-email');

    if (props.password !== null && (props.password.hash.length === 0 || props.password.salt.length === 0)) {
      return err('invalid-password');
    }

    const role = props.role ?? DEFAULT_ROLE;
    if (!isAccountRole(role)) return err('invalid-role');
    // A reviewer is always the seller's staff: without an employer it could exist but nobody
    // could manage it, so it is refused instead of persisted half-owned (#336).
    if (role === 'reviewer' && !props.employerId) return err('invalid-employer');

    return ok(
      new Merchant({
        id: props.id,
        name,
        email,
        password: props.password === null ? null : { hash: props.password.hash, salt: props.password.salt },
        role,
        // A new account has no legacy store: a reviewer's stores are assignments (#336).
        storeId: null,
        employerId: role === 'reviewer' ? (props.employerId ?? null) : null,
        disabledAt: null,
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
  /** The one role this account acts with (ADR-0020). */
  get role(): AccountRole {
    return this.state.role ?? DEFAULT_ROLE;
  }
  /** The legacy single store of a restored reviewer, read only so the migration can copy it. */
  get storeId(): StoreId | null {
    return this.state.storeId ?? null;
  }
  /** The seller who created this reviewer (#336); `null` for every other role and legacy rows. */
  get employerId(): MerchantId | null {
    return this.state.employerId ?? null;
  }
  /** When the seller removed the reviewer (#336); `null` while it can sign in. */
  get disabledAt(): Date | null {
    return this.state.disabledAt ?? null;
  }
  /** Whether this account is a reviewer (staff) rather than a seller, buyer or admin. */
  get isReviewer(): boolean {
    return this.role === 'reviewer';
  }
  /** A disabled reviewer cannot sign in and no authenticator returns it (#336). */
  get isDisabled(): boolean {
    return this.disabledAt !== null;
  }
  /** Whether the account may own and manage stores. */
  get isSeller(): boolean {
    return this.role === 'seller';
  }
  /** Opaque: only a `PasswordHasher` adapter knows how to interpret it. `null` without a password. */
  get password(): MerchantPassword | null {
    return this.state.password;
  }
  get createdAt(): Date {
    return this.state.createdAt;
  }

  /** Ends a reviewer's access (#336): the seller removed it. */
  disable(now: Date): Merchant {
    return new Merchant({ ...this.state, disabledAt: now });
  }

  toSnapshot(): MerchantSnapshot {
    return this.state;
  }
}
