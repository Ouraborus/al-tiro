import { err, ok, type Result } from '@al-tiro/domain';
import type {
  GoogleIdentity,
  GoogleIdentityVerificationError,
  GoogleIdentityVerifier,
} from '../../application/ports/google-identity-verifier.js';

/**
 * Scriptable fake of the Google ID-token verifier (`ADAPTERS=fake`, tests, E2E builds).
 *
 * It is a first-class adapter, not a test helper: the composition root wires it in fake mode, so
 * the route behaves exactly like production minus Google. A token is valid only when it was
 * registered here, which keeps "no token → 401" true; `scriptProviderUnavailable` reproduces the
 * 503 path without a network. Nothing is logged, and only registered tokens are kept.
 */
export class FakeGoogleIdentityVerifier implements GoogleIdentityVerifier {
  private readonly identities = new Map<string, GoogleIdentity>();
  private providerUnavailable = false;

  /** Makes a token verify to `identity`. Registering the same token again replaces the identity. */
  registerToken(token: string, identity: GoogleIdentity): void {
    this.identities.set(token, identity);
  }

  /** Scripts the provider path: every token answers `provider-unavailable` until cleared. */
  scriptProviderUnavailable(unavailable = true): void {
    this.providerUnavailable = unavailable;
  }

  /** Forgets every registered token and the scripted provider state (fresh test). */
  reset(): void {
    this.identities.clear();
    this.providerUnavailable = false;
  }

  async verify(idToken: string): Promise<Result<GoogleIdentity, GoogleIdentityVerificationError>> {
    if (this.providerUnavailable) return err('provider-unavailable');
    const identity = this.identities.get(idToken);
    return identity ? ok({ ...identity }) : err('invalid-token');
  }
}
