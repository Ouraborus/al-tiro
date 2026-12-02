import type { MerchantSessionDto, StoreProfileDto } from '@al-tiro/contracts';
import type { AppServices } from '../../app/composition-root';
import { isSessionInvalid } from '../../services/merchant-session';
import { nameProblem, onboardingError, type OnboardingError } from './merchant-onboarding-state';

export type CreateStoreResult =
  | { readonly ok: true; readonly store: StoreProfileDto }
  | { readonly ok: false; readonly error: OnboardingError }
  /** The merchant's session is gone: the account screen has to be shown again. */
  | { readonly ok: false; readonly error: 'session' };

/**
 * Registers a store under the signed-in merchant. The demo catalog is copied so the new store is
 * scannable the moment it is created; a real onboarding would import the merchant's own inventory.
 */
export class OnboardingService {
  constructor(private readonly services: AppServices) {}

  session(): MerchantSessionDto | null {
    return this.services.merchantSession.load();
  }

  /** The store this device registered before, if any: its dashboard stays reachable. */
  storeRecord(): StoreProfileDto | null {
    return this.services.merchantStoreRecord.load();
  }

  async create(name: string, branch: string): Promise<CreateStoreResult> {
    if (nameProblem(name)) return { ok: false, error: 'name' };

    const token = this.services.merchantSession.token();
    if (!token) return { ok: false, error: 'session' };

    const result = await this.services.merchantApi.createStore(token, {
      name: name.trim(),
      ...(branch.trim() ? { branch: branch.trim() } : {}),
      copyCatalogFrom: 'demo',
    });
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        this.services.merchantSession.clear();
        return { ok: false, error: 'session' };
      }
      return { ok: false, error: onboardingError(result.error) };
    }

    this.services.merchantStoreRecord.save(result.value);
    return { ok: true, store: result.value };
  }

  /** Leaves the merchant account on this device: token and the store remembered for `/alta`. */
  signOut(): void {
    this.services.merchantSession.clear();
    this.services.merchantStoreRecord.clear();
  }
}
