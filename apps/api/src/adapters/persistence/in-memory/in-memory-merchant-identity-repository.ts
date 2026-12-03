import type { MerchantIdentity, MerchantIdentityProvider } from '@al-tiro/domain';
import {
  IdentityInUseError,
  type MerchantIdentityRepository,
} from '../../../application/ports/repositories/merchant-identity-repository.js';

/** The identity key: `(provider, subject)` is the aggregate's primary key. */
const key = (provider: MerchantIdentityProvider, subject: string): string => `${provider}:${subject}`;

export class InMemoryMerchantIdentityRepository implements MerchantIdentityRepository {
  private readonly identities = new Map<string, MerchantIdentity>();

  async find(provider: MerchantIdentityProvider, subject: string): Promise<MerchantIdentity | null> {
    return this.identities.get(key(provider, subject)) ?? null;
  }

  async save(identity: MerchantIdentity): Promise<void> {
    const identityKey = key(identity.provider, identity.subject);
    const existing = this.identities.get(identityKey);
    if (existing && existing.merchantId !== identity.merchantId) {
      throw new IdentityInUseError(identity.provider, identity.subject);
    }
    this.identities.set(identityKey, identity);
  }
}
