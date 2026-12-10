import {
  GOOGLE_IDENTITY_PROVIDER,
  MAX_MERCHANT_NAME,
  MIN_MERCHANT_NAME,
  Merchant,
  MerchantIdentity,
  err,
  merchantId,
  isSelfSignupRole,
  normalizeMerchantEmail,
  ok,
  type IdGenerator,
  type MerchantId,
  type Result,
} from '@al-tiro/domain';
import type { Clock } from '../../ports/clock.js';
import type { GoogleIdentity, GoogleIdentityVerifier } from '../../ports/google-identity-verifier.js';
import type { MerchantTokens } from '../../ports/merchant-tokens.js';
import {
  EmailInUseError,
  IdentityInUseError,
  type MerchantIdentityRepository,
  type MerchantRepository,
} from '../../ports/repositories/index.js';
import type { MerchantSessionRepository } from '../../ports/repositories/merchant-session-repository.js';
import { openMerchantSession, type OpenedMerchantSession } from '../../services/merchant-session.js';

export interface SignInMerchantWithGoogleInput {
  readonly idToken: string;
  /**
   * The role a first-time account is created with (#301). Anything that is not a self-signup role
   * is ignored and the account becomes a seller, exactly like before roles existed.
   */
  readonly role?: string | undefined;
}

/**
 * `invalid-credentials`: the ID token was rejected (forged, expired, wrong audience, unverified
 * email) — the caller answers the same generic 401 as a wrong password.
 * `identity-provider-unavailable`: no verifier is configured, or Google's JWKS is unreachable.
 * `account-requires-password`: the verified email belongs to a merchant with a password, which
 * cannot be linked until that account proves the address (#111, #173).
 * `internal-error`: a repository race survived the retry (never expected in practice).
 */
export type SignInMerchantWithGoogleError =
  'invalid-credentials' | 'identity-provider-unavailable' | 'account-requires-password' | 'internal-error';

export interface SignInMerchantWithGoogleDependencies {
  /** `null` when no Google client id is configured: the endpoint answers 503 (ADR-0012). */
  readonly verifier: GoogleIdentityVerifier | null;
  readonly identities: MerchantIdentityRepository;
  readonly merchants: MerchantRepository;
  readonly sessions: MerchantSessionRepository;
  readonly tokens: MerchantTokens;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * Sign in a merchant with a Google ID token (ADR-0012). In order:
 *
 * 1. Verify the token (signature, issuer, audience, expiry, verified email).
 * 2. Identity `(google, sub)` found → open that merchant's normal session.
 * 3. No identity, but a **passwordless** merchant owns the verified email → link a new identity to
 *    it: it was created by an external identity, so Google proving the address is not a takeover.
 * 4. No identity, but a merchant with a **password** owns the verified email → `account-requires-
 *    password`, without linking or opening a session. Password sign-up accepts any address without
 *    proving ownership (#111), so linking here would let whoever registered the address first keep
 *    the account while the real owner attaches their Google identity (#173). The merchant proves
 *    the account with the password and can link Google once email verification exists.
 * 5. Neither → create a **passwordless** merchant (name from the token or the email local part),
 *    link the identity and open its first session. Emails are normalised, so casing differences
 *    never create a second account.
 *
 * Races between two simultaneous sign-ins are resolved by the adapters' unique keys: the loser
 * reloads the winning merchant (or identity) instead of creating a duplicate. The password-account
 * refusal is re-applied after a race too, so a concurrent password sign-up cannot be linked by
 * losing the unique-email race.
 */
export class SignInMerchantWithGoogle {
  constructor(private readonly deps: SignInMerchantWithGoogleDependencies) {}

  async execute(
    input: SignInMerchantWithGoogleInput,
  ): Promise<Result<OpenedMerchantSession, SignInMerchantWithGoogleError>> {
    if (this.deps.verifier === null) return err('identity-provider-unavailable');

    const verified = await this.deps.verifier.verify(input.idToken);
    if (!verified.ok) {
      return err(
        verified.error === 'invalid-token' ? 'invalid-credentials' : 'identity-provider-unavailable',
      );
    }

    const now = this.deps.clock.now();
    let merchant: Result<Merchant, SignInMerchantWithGoogleError>;
    try {
      merchant = await this.resolveMerchant(verified.value, now, input.role);
    } catch (error) {
      // Only a race that survived the retry lands here; repositories answer expected failures
      // with Result values, so anything else is a bug and is thrown.
      if (error instanceof EmailInUseError || error instanceof IdentityInUseError) {
        return err('internal-error');
      }
      throw error;
    }
    if (!merchant.ok) return merchant;
    // A removed reviewer cannot sign in, not even through a linked Google identity (#336).
    if (merchant.value.isDisabled) return err('invalid-credentials');

    return ok(await openMerchantSession(this.deps, merchant.value));
  }

  /** Finds, links or creates the merchant behind a verified Google identity. */
  private async resolveMerchant(
    identity: GoogleIdentity,
    now: Date,
    role?: string,
  ): Promise<Result<Merchant, SignInMerchantWithGoogleError>> {
    const linked = await this.deps.identities.find(GOOGLE_IDENTITY_PROVIDER, identity.subject);
    if (linked) return ok(await this.merchantOf(linked.merchantId));

    const email = normalizeMerchantEmail(identity.email);
    const owner = await this.deps.merchants.findByEmail(email);
    if (owner) return this.link(identity, email, owner, now);

    const registered = Merchant.register({
      id: merchantId(this.deps.ids.next()),
      name: merchantName(identity),
      email,
      password: null,
      // A shopper who tapped Google on the way from a store becomes a buyer (#301); the default
      // for every other case stays `seller`, and an existing account never changes role.
      ...(isSelfSignupRole(role) ? { role } : {}),
      now,
    });
    if (!registered.ok) {
      // The verifier already accepted the claims; an unusable email here is an internal bug.
      throw new Error('A verified Google email is not a valid merchant email');
    }

    try {
      await this.deps.merchants.save(registered.value);
    } catch (error) {
      if (!(error instanceof EmailInUseError)) throw error;
      // Two first-time Google sign-ins for the same email raced: the unique index picked one,
      // and the loser links its identity to the winner (same account, both methods work).
      const raced = await this.deps.merchants.findByEmail(email);
      if (!raced) throw error;
      return this.link(identity, email, raced, now);
    }

    return this.link(identity, email, registered.value, now);
  }

  /**
   * Links the external identity to the merchant, unless the merchant has a password: that account
   * has not proven ownership of the address until email verification ships (#111, #173).
   *
   * A concurrent save for the same merchant is idempotent; if another request linked the same
   * `(provider, subject)` to a different merchant (a concurrent sign-in with an older email claim),
   * the stored link is the source of truth and its merchant signs in.
   */
  private async link(
    identity: GoogleIdentity,
    email: string,
    merchant: Merchant,
    now: Date,
  ): Promise<Result<Merchant, SignInMerchantWithGoogleError>> {
    if (merchant.password !== null) return err('account-requires-password');

    const linked = MerchantIdentity.link({
      provider: GOOGLE_IDENTITY_PROVIDER,
      subject: identity.subject,
      merchantId: merchant.id,
      email,
      now,
    });
    if (!linked.ok) throw new Error('A verified Google email is not a valid merchant email');

    try {
      await this.deps.identities.save(linked.value);
      return ok(merchant);
    } catch (error) {
      if (!(error instanceof IdentityInUseError)) throw error;
      const winner = await this.deps.identities.find(GOOGLE_IDENTITY_PROVIDER, identity.subject);
      if (!winner) throw error;
      return ok(await this.merchantOf(winner.merchantId));
    }
  }

  private async merchantOf(id: MerchantId): Promise<Merchant> {
    const merchant = await this.deps.merchants.findById(id);
    if (!merchant) throw new Error(`Merchant ${id} of a linked identity no longer exists`);
    return merchant;
  }
}

/**
 * The account name for a Google-created merchant: the verified name when it fits the domain's
 * bounds, else the email local part, else a neutral fallback. Never fails: a Google account must
 * always be able to sign in.
 */
function merchantName(identity: GoogleIdentity): string {
  const localPart = identity.email.split('@')[0] ?? '';
  const candidates = [identity.name ?? '', localPart, 'Comercio'];
  for (const candidate of candidates) {
    const name = candidate.trim().replace(/\s+/g, ' ');
    if (name.length >= MIN_MERCHANT_NAME && name.length <= MAX_MERCHANT_NAME) return name;
  }
  return 'Comercio';
}
