import {
  Merchant,
  err,
  isSelfSignupRole,
  isValidMerchantEmail,
  merchantId,
  normalizeMerchantEmail,
  ok,
  type AccountRole,
  type IdGenerator,
  type Result,
} from '@al-tiro/domain';
import type { Clock } from '../../ports/clock.js';
import type { MerchantTokens } from '../../ports/merchant-tokens.js';
import type { PasswordHasher } from '../../ports/password-hasher.js';
import { EmailInUseError, type MerchantRepository } from '../../ports/repositories/merchant-repository.js';
import type { MerchantSessionRepository } from '../../ports/repositories/merchant-session-repository.js';
import { openMerchantSession, type OpenedMerchantSession } from '../../services/merchant-session.js';

export interface SignUpMerchantInput {
  readonly name: string;
  readonly email: string;
  readonly password: string;
  /**
   * What the person is joining as. Only `buyer` and `seller` are self-assigned; a reviewer or an
   * admin account is provisioned by the operator, never by the sign-up form (ADR-0020).
   */
  readonly role?: AccountRole | undefined;
}

export type SignUpMerchantError = 'validation-failed' | 'email-taken';

export interface SignUpMerchantDependencies {
  readonly merchants: MerchantRepository;
  readonly sessions: MerchantSessionRepository;
  readonly passwords: PasswordHasher;
  readonly tokens: MerchantTokens;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * Creates a merchant account and opens its first session.
 *
 * Duplicate email is `email-taken` (the contract says so: the sign-up form must tell the
 * merchant to sign in instead). The email is normalised first, so the check is case-insensitive.
 */
export class SignUpMerchant {
  constructor(private readonly deps: SignUpMerchantDependencies) {}

  async execute(input: SignUpMerchantInput): Promise<Result<OpenedMerchantSession, SignUpMerchantError>> {
    const role = input.role ?? 'seller';
    // `reviewer`/`admin` are never self-assigned: refusing here keeps the HTTP route from
    // becoming a privilege-escalation endpoint.
    if (!isSelfSignupRole(role)) return err('validation-failed');

    const email = normalizeMerchantEmail(input.email);
    if (!isValidMerchantEmail(email)) return err('validation-failed');
    if (await this.deps.merchants.findByEmail(email)) return err('email-taken');

    const password = await this.deps.passwords.hash(input.password);
    const merchant = Merchant.register({
      id: merchantId(this.deps.ids.next()),
      name: input.name,
      email,
      password,
      role,
      now: this.deps.clock.now(),
    });
    if (!merchant.ok) return err('validation-failed');

    try {
      await this.deps.merchants.save(merchant.value);
    } catch (error) {
      // Two sign-ups for the same email in flight: the database unique index decides, and the
      // loser sees exactly what a sequential duplicate sees.
      if (error instanceof EmailInUseError) return err('email-taken');
      throw error;
    }

    return ok(await openMerchantSession(this.deps, merchant.value));
  }
}
