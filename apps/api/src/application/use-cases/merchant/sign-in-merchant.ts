import { err, normalizeMerchantEmail, ok, type MerchantPassword, type Result } from '@al-tiro/domain';
import type { Clock } from '../../ports/clock.js';
import type { MerchantTokens } from '../../ports/merchant-tokens.js';
import type { PasswordHasher } from '../../ports/password-hasher.js';
import type { MerchantRepository } from '../../ports/repositories/merchant-repository.js';
import type { MerchantSessionRepository } from '../../ports/repositories/merchant-session-repository.js';
import { openMerchantSession, type OpenedMerchantSession } from '../../services/merchant-session.js';

export interface SignInMerchantInput {
  readonly email: string;
  readonly password: string;
}

export type SignInMerchantError = 'invalid-credentials';

export interface SignInMerchantDependencies {
  readonly merchants: MerchantRepository;
  readonly sessions: MerchantSessionRepository;
  readonly passwords: PasswordHasher;
  readonly tokens: MerchantTokens;
  readonly clock: Clock;
}

/**
 * A scrypt hash of a password nobody uses: verifying against it when the email is unknown keeps
 * the response time of "no such account" and "wrong password" indistinguishable, so the endpoint
 * cannot be used to enumerate merchants. Generated with the adapter's own cost parameters.
 */
const DUMMY_CREDENTIAL: MerchantPassword = {
  hash: 'cfb5f17dc83e253f8f0197174b51104e97636c77b347a3c27f5d7c4443c6a27f16adbc1ef837c84cf37de52f5935d3490f21228ba65cd9eb2f84ffa89a2c31c9',
  salt: '415102bed800fa0e424022104ad93be3',
};

/**
 * Signs a merchant in with email and password.
 *
 * An unknown email and a wrong password answer the same `invalid-credentials`, with the same
 * wording and comparable timing: no account enumeration.
 */
export class SignInMerchant {
  constructor(private readonly deps: SignInMerchantDependencies) {}

  async execute(input: SignInMerchantInput): Promise<Result<OpenedMerchantSession, SignInMerchantError>> {
    const merchant = await this.deps.merchants.findByEmail(normalizeMerchantEmail(input.email));
    const valid = await this.deps.passwords.verify(input.password, merchant?.password ?? DUMMY_CREDENTIAL);
    // A removed reviewer answers exactly like a wrong password, and only after the hash was
    // verified, so the timing does not reveal that the account exists but is disabled (#336).
    if (!merchant || !valid || merchant.isDisabled) return err('invalid-credentials');
    return ok(await openMerchantSession(this.deps, merchant));
  }
}
