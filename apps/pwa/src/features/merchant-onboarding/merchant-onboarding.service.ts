import type { StoreProfileDto } from '@al-tiro/contracts';
import type { AppServices } from '../../app/composition-root';
import { nameProblem, onboardingError, type OnboardingError } from './merchant-onboarding-state';

export type CreateStoreResult =
  | { readonly ok: true; readonly store: StoreProfileDto }
  | { readonly ok: false; readonly error: OnboardingError };

/**
 * Registers a store. The demo catalog is copied so the new store is scannable the moment it is
 * created; a real onboarding would import the merchant's own inventory.
 */
export class OnboardingService {
  constructor(private readonly services: AppServices) {}

  async create(name: string, branch: string): Promise<CreateStoreResult> {
    if (nameProblem(name)) return { ok: false, error: 'name' };

    const result = await this.services.merchantApi.createStore({
      name: name.trim(),
      ...(branch.trim() ? { branch: branch.trim() } : {}),
      copyCatalogFrom: 'demo',
    });
    return result.ok
      ? { ok: true, store: result.value }
      : { ok: false, error: onboardingError(result.error) };
  }
}
