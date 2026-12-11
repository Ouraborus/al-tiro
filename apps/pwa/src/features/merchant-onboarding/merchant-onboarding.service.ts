import type { MerchantStoreDto, StoreProfileDto } from '@al-tiro/contracts';
import { apiError, type AppError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import { clearMerchantState } from '../../services/merchant-state';
import { isSessionInvalid, type MerchantSession } from '../../services/merchant-session';
import { nameProblem, type OnboardingFailure } from './merchant-onboarding-state';

export type CreateStoreResult =
  | { readonly ok: true; readonly store: StoreProfileDto }
  | { readonly ok: false; readonly failure: OnboardingFailure }
  /** The merchant's session is gone: the account screen has to be shown again. */
  | { readonly ok: false; readonly error: 'session' };

/** Everything the stores section above the form can show. */
export type ListStoresResult =
  | { readonly ok: true; readonly stores: readonly MerchantStoreDto[] }
  | { readonly ok: false; readonly error: 'session' }
  /**
   * No network. The device's remembered store is the only thing left, and it is explicitly a
   * fallback: the screen labels it offline instead of pretending it is the account's list.
   */
  | { readonly ok: false; readonly error: 'offline'; readonly record: StoreProfileDto | null }
  | { readonly ok: false; readonly error: 'unavailable'; readonly failure: AppError };

/**
 * Registers a store under the signed-in merchant and reads the merchant's existing stores.
 *
 * The store list comes from the API, never from the device: `/alta` and `/panel` have to work on
 * a phone that never created the store (a merchant signing in on a new phone). When the same
 * response offers a catalog template (`demo` in the debug environment, none in production), the
 * new store copies it so it is scannable the moment it is created (#296).
 */
export class OnboardingService {
  constructor(private readonly services: AppServices) {}

  session(): MerchantSession | null {
    return this.services.merchantSession.load();
  }

  /** The merchant's stores, oldest first, as the server scopes them to this session. */
  async listStores(): Promise<ListStoresResult> {
    if (!this.services.merchantSession.load()) return { ok: false, error: 'session' };

    const result = await this.services.merchantApi.listStores();
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { ok: false, error: 'session' };
      }
      if (result.error === 'network-unavailable') {
        return { ok: false, error: 'offline', record: this.services.merchantStoreRecord.load() };
      }
      return {
        ok: false,
        error: 'unavailable',
        failure: apiError(result.error, result.status, result),
      };
    }
    return { ok: true, stores: result.value.stores };
  }

  /**
   * Renames a store (#385). `'session'` sends the owner back to sign in; any other failure keeps
   * the sheet open with its message.
   */
  async rename(
    storeId: string,
    name: string,
    branch: string,
  ): Promise<'ok' | 'session' | 'invalid' | 'failed'> {
    const result = await this.services.merchantApi.renameStore(storeId, {
      name: name.trim(),
      branch: branch.trim() || null,
    });
    if (result.ok) return 'ok';
    if (isSessionInvalid(result.error)) {
      clearMerchantState(this.services);
      return 'session';
    }
    return result.error === 'validation-failed' ? 'invalid' : 'failed';
  }

  /** Archives a store (#385) and forgets it on this device when it was the remembered one. */
  async archive(storeId: string, reason: string): Promise<'ok' | 'session' | 'failed'> {
    const result = await this.services.merchantApi.archiveStore(storeId, reason.trim() || null);
    if (result.ok) {
      if (this.services.merchantStoreRecord.find(storeId)) this.services.merchantStoreRecord.clear();
      return 'ok';
    }
    if (isSessionInvalid(result.error)) {
      clearMerchantState(this.services);
      return 'session';
    }
    return 'failed';
  }

  async create(name: string, branch: string): Promise<CreateStoreResult> {
    if (nameProblem(name)) return { ok: false, failure: { kind: 'field', field: 'name' } };

    if (!this.services.merchantSession.load()) return { ok: false, error: 'session' };

    // The catalog template comes from the API, never from a guessed code (#296): production has
    // none, so the store is created with an empty catalog. A transient failure to read it only
    // costs the copy, never the registration.
    const copiedFrom = await this.catalogTemplate();
    if (copiedFrom === 'session') {
      clearMerchantState(this.services);
      return { ok: false, error: 'session' };
    }

    const result = await this.services.merchantApi.createStore({
      name: name.trim(),
      ...(branch.trim() ? { branch: branch.trim() } : {}),
      ...(copiedFrom !== null ? { copyCatalogFrom: copiedFrom } : {}),
    });
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { ok: false, error: 'session' };
      }
      // `validation-failed`, `invalid-entry-code` and `entry-code-taken` are the server refusing
      // the name, the only field it validates beyond the contract: keep it on the field.
      if (
        result.error === 'validation-failed' ||
        result.error === 'invalid-entry-code' ||
        result.error === 'entry-code-taken'
      ) {
        return { ok: false, failure: { kind: 'field', field: 'name' } };
      }
      return { ok: false, failure: { kind: 'api', error: apiError(result.error, result.status, result) } };
    }

    this.services.merchantStoreRecord.save(result.value);
    return { ok: true, store: result.value };
  }

  /**
   * The entry code of the catalog template the deployment offers, `null` when it offers none,
   * or `'session'` when the API no longer accepts the session. `/alta` already loads the
   * merchant's stores response, so this is the one place that knows whether `copyCatalogFrom`
   * is safe to send (#296).
   */
  private async catalogTemplate(): Promise<string | null | 'session'> {
    const listed = await this.services.merchantApi.listStores();
    if (!listed.ok) return isSessionInvalid(listed.error) ? 'session' : null;
    return listed.value.catalogTemplate?.entryCode ?? null;
  }

  /**
   * Signs the merchant out: forgets the account and the store remembered for `/alta`, and revokes
   * the server session (best-effort). The local state goes first, so signing out never waits on
   * the network; if the call fails the API's HttpOnly cookie expires on its own.
   */
  signOut(): Promise<void> {
    clearMerchantState(this.services);
    return this.services.merchantApi.signOut().then(
      () => undefined,
      () => undefined,
    );
  }
}
