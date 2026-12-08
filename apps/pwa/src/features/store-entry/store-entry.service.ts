import { apiError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import { shopperDemoMode } from '../../app/demo-mode';
import { clearMerchantState } from '../../services/merchant-state';
import { isSessionInvalid } from '../../services/merchant-session';
import type { EntryState } from './store-entry-state';

/** The entry screen's use of the app services. No DOM. */
export class StoreEntryService {
  constructor(private readonly services: AppServices) {}

  /**
   * Opens the store behind `storeCode`. Scanning the same QR again resumes the open visit (the
   * cart is kept); `fresh` starts a new one. Entering needs a connection once.
   */
  async enter(storeCode: string, { fresh = false } = {}): Promise<EntryState> {
    const { api, session, scans, connectivity, camera, preferences } = this.services;
    const current = session.load();
    if (!fresh && current && session.entryCode() === storeCode) {
      this.services.bus.emit('demo-mode', shopperDemoMode(current.store));
      return { kind: 'resume', session: current };
    }
    if (!connectivity.online) return { kind: 'error', error: apiError('network-unavailable') };

    const result = await api.startSession(storeCode);
    if (!result.ok) {
      // The account session the API rejected can outlive the local hint (revoked cookie, role
      // changed, another device signed out). Entering cannot succeed until the buyer signs in
      // again: clear the shared-device traces and send them to the one login, not to a generic
      // error with an unwinnable "retry".
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { kind: 'session' };
      }
      return { kind: 'error', error: apiError(result.error, result.status, result) };
    }

    // A previous visit (another store, or "start over") ends here, with any scans it left.
    if (current) scans.discard(current.sessionId);
    session.save(result.value, storeCode);
    this.services.bus.emit('cart-changed', { cart: result.value.cart });
    // The shell's demo-mode notice follows this store from now on (#213).
    this.services.bus.emit('demo-mode', shopperDemoMode(result.value.store));

    return {
      kind: 'welcome',
      session: result.value,
      firstVisit: !preferences.has('intro-seen'),
      askCamera: (await camera.status()) === 'prompt',
    };
  }

  /**
   * The shopper tapped "Empezar a escanear". The browser's camera prompt appears now, right
   * after our explanation, instead of on top of the scanner. A refusal is not an error here:
   * the scanner offers typing the code instead.
   */
  async begin(askCamera: boolean): Promise<void> {
    this.services.preferences.set('intro-seen');
    if (askCamera) await this.services.camera.request();
  }
}
