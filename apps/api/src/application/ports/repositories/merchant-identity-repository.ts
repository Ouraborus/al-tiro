import type { MerchantIdentity, MerchantIdentityProvider } from '@al-tiro/domain';

/**
 * Port: external identities linked to merchant accounts (ADR-0012).
 *
 * An identity is keyed by `(provider, subject)`: one Google account signs in exactly one merchant,
 * and a merchant may hold several identities. The asserted email is normalised by the domain
 * aggregate, so lookups and links use the same form as `Merchant.email`.
 */
export interface MerchantIdentityRepository {
  /** Looks an identity up by its key; `subject` must already be trimmed. */
  find(provider: MerchantIdentityProvider, subject: string): Promise<MerchantIdentity | null>;
  /**
   * Inserts or replaces by `(provider, subject)`. Saving the same identity again for the same
   * merchant is idempotent; saving it for a **different** merchant throws `IdentityInUseError`
   * (the caller catches the race and opens the owner's session instead).
   */
  save(identity: MerchantIdentity): Promise<void>;
}

/**
 * Thrown by `MerchantIdentityRepository.save` when another merchant already owns the
 * `(provider, subject)` pair. Two sign-ins racing to link the same Google account can only
 * produce one owner; the loser recovers by reloading the identity.
 */
export class IdentityInUseError extends Error {
  constructor(
    readonly provider: string,
    readonly subject: string,
  ) {
    // The subject is an opaque identifier, but it is still the provider's user id: keep it out.
    super(`A merchant identity for provider ${provider} already belongs to another account`);
    this.name = 'IdentityInUseError';
  }
}
