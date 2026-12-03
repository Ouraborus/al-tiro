import type { Result } from '@al-tiro/domain';

/**
 * What a verified Google ID token asserts. It only exists after the signature and the claims
 * have been checked by a `GoogleIdentityVerifier`, so the fields are trusted by the use cases.
 */
export interface GoogleIdentity {
  /** Google's stable account id (`sub`). Never the email: it can change. */
  readonly subject: string;
  /** The verified email Google asserted (normalisation happens in the domain aggregate). */
  readonly email: string;
  /** Display name from the token, when Google sent one. */
  readonly name: string | null;
  /** Always `true`: a token whose email is not verified is rejected by the verifier. */
  readonly emailVerified: true;
}

export type GoogleIdentityVerificationError = 'invalid-token' | 'provider-unavailable';

/**
 * Port: verify a Google Identity Services ID token (ADR-0012).
 *
 * Contract, verified for every adapter
 * (`apps/api/test/adapters/auth/google-identity-verifier.test.ts`):
 * - `verify` returns the verified identity only when the RS256 signature is valid with the key
 *   named by the token's `kid`, the issuer is Google, the audience is our client id, the token
 *   is not expired at the injected `Clock` and the email is verified.
 * - A malformed, forged or expired token is `invalid-token`; an unreachable or unusable JWKS is
 *   `provider-unavailable`. Expected failures are values, never exceptions.
 * - The ID token, its claims and the JWKS body are never logged.
 *
 * Real adapter: `adapters/auth/google-identity-verifier.ts` (JWKS via `node:crypto`).
 * Fake adapter: `adapters/auth/fake-google-identity-verifier.ts` (scriptable, `ADAPTERS=fake`).
 */
export interface GoogleIdentityVerifier {
  verify(idToken: string): Promise<Result<GoogleIdentity, GoogleIdentityVerificationError>>;
}
