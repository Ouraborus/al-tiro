import {
  ENDPOINTS,
  GoogleSignInRequest,
  MerchantSignInRequest,
  MerchantSignUpRequest,
  type ErrorCode,
  type MerchantSignedOutResponse,
} from '@al-tiro/contracts';
import { Router, type Request, type Response } from 'express';
import type { Clock } from '../../../application/ports/clock.js';
import type { MerchantAuthenticator } from '../../../application/ports/merchant-authenticator.js';
import type { AuthThrottle } from '../../../application/services/auth-throttle.js';
import type { OpenedMerchantSession } from '../../../application/services/merchant-session.js';
import type {
  SignInMerchant,
  SignInMerchantError,
} from '../../../application/use-cases/merchant/sign-in-merchant.js';
import type {
  SignInMerchantWithGoogle,
  SignInMerchantWithGoogleError,
} from '../../../application/use-cases/merchant/sign-in-merchant-with-google.js';
import type { SignOutMerchant } from '../../../application/use-cases/merchant/sign-out-merchant.js';
import type {
  SignUpMerchant,
  SignUpMerchantError,
} from '../../../application/use-cases/merchant/sign-up-merchant.js';
import { merchantToDto } from '../dto-mappers.js';
import {
  body,
  clearMerchantSessionCookie,
  enforceMerchantCsrf,
  merchantCredential,
  merchantIdentity,
  route,
  sendError,
  sendRateLimited,
  setMerchantSessionCookie,
} from '../http-support.js';

const SIGN_UP_ERRORS: Record<SignUpMerchantError, ErrorCode> = {
  'validation-failed': 'validation-failed',
  'email-taken': 'email-taken',
};

const SIGN_IN_ERRORS: Record<SignInMerchantError, ErrorCode> = {
  'invalid-credentials': 'invalid-credentials',
};

const GOOGLE_SIGN_IN_ERRORS: Record<SignInMerchantWithGoogleError, ErrorCode> = {
  'invalid-credentials': 'invalid-credentials',
  'identity-provider-unavailable': 'identity-provider-unavailable',
  'account-requires-password': 'account-requires-password',
  'internal-error': 'internal-error',
};

/** Developer-facing messages: the PWA shows its own copy per error code. */
const GOOGLE_SIGN_IN_MESSAGES: Record<SignInMerchantWithGoogleError, string> = {
  'invalid-credentials': 'Invalid Google credential',
  'identity-provider-unavailable': 'Could not verify the Google identity right now',
  'account-requires-password':
    'The verified Google email belongs to a password account; sign in with the password first (#111)',
  'internal-error': 'Could not complete the Google sign-in',
};

export interface MerchantAuthRouterDependencies {
  readonly auth: MerchantAuthenticator;
  readonly signUp: SignUpMerchant;
  readonly signIn: SignInMerchant;
  /** Google ID-token sign-in: create, link or sign in a merchant (#117, ADR-0012). */
  readonly signInWithGoogle: SignInMerchantWithGoogle;
  readonly signOut: SignOutMerchant;
  /** Computes the session cookie's `Max-Age` from the clock that issued `expiresAt`. */
  readonly clock: Clock;
  /** Rate limiting for the anonymous credential routes (#110). */
  readonly throttle: AuthThrottle;
}

/**
 * Merchant account routes: the three anonymous credential endpoints, the authenticated
 * sign-out and the current-session read. Split from the store/payment routes of `merchantRoutes`
 * so a change to one identity flow never needs the whole HTTP layer in context (#184).
 */
export function merchantAuthRouter(deps: MerchantAuthRouterDependencies): Router {
  const router = Router();

  /**
   * The session response of sign-up/sign-in: both transports are delivered at once. The JSON
   * token keeps API clients, the MCP server and the bearer integration tests working; the
   * HttpOnly cookie is how the browser holds the very same session (ADR-0011).
   */
  const openSession = (req: Request, res: Response, session: OpenedMerchantSession): void => {
    setMerchantSessionCookie(req, res, session.token, session.expiresAt, deps.clock.now());
    res.set('cache-control', 'no-store').json({
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      merchant: merchantToDto(session.merchant),
    });
  };

  router.post(route(ENDPOINTS.merchantSignUp), async (req, res) => {
    const input = body(MerchantSignUpRequest, req, res);
    if (!input) return;
    // Sign-up has no credential to reject, so every accepted request counts before the use case:
    // the endpoint creates accounts and spends scrypt CPU, so it is the one worth limiting first.
    const decision = await deps.throttle.checkMerchantSignUp(req.ip ?? null);
    if (!decision.allowed) return sendRateLimited(res, decision.retryAfterSeconds);
    await deps.throttle.countMerchantSignUpAttempt(req.ip ?? null);
    const result = await deps.signUp.execute(input);
    if (!result.ok) return sendError(res, SIGN_UP_ERRORS[result.error], 'Could not create the account');
    openSession(req, res, result.value);
  });

  router.post(route(ENDPOINTS.merchantSignIn), async (req, res) => {
    const input = body(MerchantSignInRequest, req, res);
    if (!input) return;
    const decision = await deps.throttle.checkMerchantSignIn(input.email, req.ip ?? null);
    if (!decision.allowed) return sendRateLimited(res, decision.retryAfterSeconds);
    const result = await deps.signIn.execute(input);
    if (!result.ok) {
      await deps.throttle.registerMerchantSignInFailure(input.email, req.ip ?? null);
      // The generic 401 for a wrong password and an unknown email (ADR-0008): no enumeration.
      return sendError(res, SIGN_IN_ERRORS[result.error], 'Wrong email or password');
    }
    // The password was proved: the email identity starts fresh, while the IP keeps its count.
    await deps.throttle.clearMerchantSignIn(input.email);
    openSession(req, res, result.value);
  });

  router.post(route(ENDPOINTS.merchantGoogleSignIn), async (req, res) => {
    const input = body(GoogleSignInRequest, req, res);
    if (!input) return;
    // Anonymous and credential-only: a dedicated per-IP bucket keeps a token-guessing client from
    // making the JWKS path a load amplifier (#117). Success is not cleared: there is no identity
    // bucket to forget, and a valid token has already proved nothing to protect.
    const decision = await deps.throttle.checkGoogleSignIn(req.ip ?? null);
    if (!decision.allowed) return sendRateLimited(res, decision.retryAfterSeconds);
    const result = await deps.signInWithGoogle.execute(input);
    if (!result.ok) {
      await deps.throttle.registerGoogleSignInFailure(req.ip ?? null);
      return sendError(res, GOOGLE_SIGN_IN_ERRORS[result.error], GOOGLE_SIGN_IN_MESSAGES[result.error]);
    }
    openSession(req, res, result.value);
  });

  router.post(route(ENDPOINTS.merchantSignOut), async (req, res) => {
    const credential = merchantCredential(req);
    // A cross-site request must not be able to end the session; a request with no credential at
    // all has nothing to forge and is answered like a second sign-out.
    if (credential && !enforceMerchantCsrf(req, res, credential.source)) return;
    await deps.signOut.execute(credential?.token ?? null);
    // Always clear the cookie, even when the credential was absent or already invalid: the answer
    // never reveals whether a session existed (ADR-0011).
    clearMerchantSessionCookie(req, res);
    const body: MerchantSignedOutResponse = { signedOut: true };
    res.set('cache-control', 'no-store').json(body);
  });

  router.get(route(ENDPOINTS.merchantMe), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
    if (!merchant) return;
    res.set('cache-control', 'no-store').json(merchantToDto(merchant));
  });

  return router;
}
