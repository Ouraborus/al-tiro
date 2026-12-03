import { err, ok, type Result } from '../shared/result.js';
import type { MerchantId } from '../shared/ids.js';
import { isValidMerchantEmail, normalizeMerchantEmail } from './merchant.js';

/**
 * External identity providers that can sign a merchant in (ADR-0012). Today only Google; the
 * list exists so the aggregate, the repository key and the port all agree on the literals.
 */
export const MERCHANT_IDENTITY_PROVIDERS = ['google'] as const;
export type MerchantIdentityProvider = (typeof MERCHANT_IDENTITY_PROVIDERS)[number];

/** The provider Google uses for consumer accounts; the value stored for `provider`. */
export const GOOGLE_IDENTITY_PROVIDER: MerchantIdentityProvider = 'google';

/** Google `sub` is a stable opaque id well below this bound; the cap keeps the SQL key sane. */
export const MAX_IDENTITY_SUBJECT_LENGTH = 255;

export type MerchantIdentityError = 'invalid-provider' | 'invalid-subject' | 'invalid-email';

export interface MerchantIdentitySnapshot {
  readonly provider: MerchantIdentityProvider;
  /** The provider's stable account id (Google `sub`), trimmed. */
  readonly subject: string;
  /** The merchant this external account signs in. One subject maps to exactly one merchant. */
  readonly merchantId: MerchantId;
  /** The email the provider asserted, normalised exactly like `Merchant.email`. */
  readonly email: string;
  readonly createdAt: Date;
}

/**
 * An external identity linked to a merchant account: provider `'google'`, the provider's stable
 * subject (`sub`) and the merchant it belongs to.
 *
 * The pair `(provider, subject)` is the identity's primary key, so a Google account can only ever
 * sign in one merchant, and one merchant may hold several identities later (Apple, a second
 * Google account). The asserted email is kept for auditing the link; a change of email at Google
 * does not move the merchant (ADR-0012).
 */
export class MerchantIdentity {
  private constructor(private readonly state: MerchantIdentitySnapshot) {}

  /** Rebuilds an identity from storage. Stored values are trusted and only normalised. */
  static restore(snapshot: MerchantIdentitySnapshot): MerchantIdentity {
    return new MerchantIdentity({
      ...snapshot,
      subject: snapshot.subject.trim(),
      email: normalizeMerchantEmail(snapshot.email),
    });
  }

  static link(props: {
    readonly provider: MerchantIdentityProvider;
    readonly subject: string;
    readonly merchantId: MerchantId;
    readonly email: string;
    readonly now: Date;
  }): Result<MerchantIdentity, MerchantIdentityError> {
    if (!MERCHANT_IDENTITY_PROVIDERS.includes(props.provider)) return err('invalid-provider');

    const subject = props.subject.trim();
    if (subject.length === 0 || subject.length > MAX_IDENTITY_SUBJECT_LENGTH) {
      return err('invalid-subject');
    }

    const email = normalizeMerchantEmail(props.email);
    if (!isValidMerchantEmail(email)) return err('invalid-email');

    return ok(
      new MerchantIdentity({
        provider: props.provider,
        subject,
        merchantId: props.merchantId,
        email,
        createdAt: props.now,
      }),
    );
  }

  get provider(): MerchantIdentityProvider {
    return this.state.provider;
  }
  get subject(): string {
    return this.state.subject;
  }
  get merchantId(): MerchantId {
    return this.state.merchantId;
  }
  get email(): string {
    return this.state.email;
  }
  get createdAt(): Date {
    return this.state.createdAt;
  }

  /** Whether this identity is the one a `(provider, subject)` lookup names. */
  matches(provider: MerchantIdentityProvider, subject: string): boolean {
    return this.state.provider === provider && this.state.subject === subject.trim();
  }

  toSnapshot(): MerchantIdentitySnapshot {
    return this.state;
  }
}
