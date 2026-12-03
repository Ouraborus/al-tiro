import { apiError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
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
    if (!fresh && current && session.entryCode() === storeCode) return { kind: 'resume', session: current };
    if (!connectivity.online) return { kind: 'error', error: apiError('network-unavailable') };

    const result = await api.startSession(storeCode);
    if (!result.ok) return { kind: 'error', error: apiError(result.error, result.status, result) };

    // A previous visit (another store, or "start over") ends here, with any scans it left.
    if (current) scans.discard(current.sessionId);
    session.save(result.value, storeCode);
    this.services.bus.emit('cart-changed', { cart: result.value.cart });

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
