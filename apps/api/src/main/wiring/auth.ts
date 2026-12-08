import { FakeGoogleIdentityVerifier } from '../../adapters/auth/fake-google-identity-verifier.js';
import { GoogleJwksIdentityVerifier } from '../../adapters/auth/google-identity-verifier.js';
import { HashedMerchantTokens } from '../../adapters/auth/hashed-merchant-tokens.js';
import { SessionMerchantAuthenticator } from '../../adapters/auth/session-merchant-authenticator.js';
import { ScryptPasswordHasher } from '../../adapters/crypto/scrypt-password-hasher.js';
import type { GoogleIdentityVerifier } from '../../application/ports/google-identity-verifier.js';
import { AuthThrottle } from '../../application/services/auth-throttle.js';
import type { AppConfig } from '../config.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';

/**
 * The one authentication track: an account session.
 * - merchant: scrypt password hashes and opaque database sessions behind an HttpOnly cookie
 *   (#116), plus Google sign-in (#117, ADR-0012).
 * - staff: the same account session, when the account's role is `reviewer` (ADR-0020); the
 *   legacy store PIN/staff token pair is gone.
 * The same throttle serves every anonymous credential route; its counters live in `auth_throttle`,
 * so a second API instance sees the same windows (#110).
 */
export interface Auth {
  readonly merchantTokens: HashedMerchantTokens;
  readonly passwords: ScryptPasswordHasher;
  readonly merchantAuth: SessionMerchantAuthenticator;
  readonly throttle: AuthThrottle;
  /** Real verifier when `GOOGLE_CLIENT_ID` is configured; `null` means "unavailable". */
  readonly googleIdentityVerifier: GoogleIdentityVerifier | null;
  /** Scriptable stand-in in fake mode (tests and E2E builds); `null` with real adapters. */
  readonly fakeGoogleIdentityVerifier: FakeGoogleIdentityVerifier | null;
}

export interface AuthDeps {
  readonly config: AppConfig;
  readonly runtime: Runtime;
  readonly persistence: Persistence;
}

export function wireAuth({ config, runtime, persistence }: AuthDeps): Auth {
  const { clock, logger } = runtime;

  const merchantTokens = new HashedMerchantTokens();
  const passwords = new ScryptPasswordHasher();
  const merchantAuth = new SessionMerchantAuthenticator({
    merchants: persistence.repositories.merchants,
    sessions: persistence.repositories.merchantSessions,
    tokens: merchantTokens,
    clock,
  });
  const throttle = new AuthThrottle({
    attempts: persistence.repositories.authAttempts,
    clock,
    logger,
    limits: config.authThrottle,
  });
  // Google sign-in (#117): fake mode always wires the scriptable stand-in, so the route exists
  // (unknown token → 401) even without GOOGLE_CLIENT_ID. Real modes verify ID tokens only when a
  // client id is configured; without one the use case answers `identity-provider-unavailable`.
  const fakeGoogleIdentityVerifier = config.adapters === 'fake' ? new FakeGoogleIdentityVerifier() : null;
  const googleIdentityVerifier: GoogleIdentityVerifier | null =
    fakeGoogleIdentityVerifier ??
    (config.googleClientId === null
      ? null
      : new GoogleJwksIdentityVerifier({ clientId: config.googleClientId, clock, logger }));

  return {
    merchantTokens,
    passwords,
    merchantAuth,
    throttle,
    googleIdentityVerifier,
    fakeGoogleIdentityVerifier,
  };
}
