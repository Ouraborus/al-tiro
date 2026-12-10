import type { SessionDto } from '@al-tiro/contracts';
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
   * Opens the store behind `storeCode`. Scanning the QR as a signed-in buyer goes straight to
   * scan mode (#341); the screen is kept only when a decision is needed (an open cart in another
   * store, a paid visit in this one) or when the store cannot be opened. `fresh` starts a new
   * visit, i.e. the "start over" answer to a resume prompt. Entering needs a connection once.
   */
  async enter(storeCode: string, { fresh = false } = {}): Promise<EntryState> {
    const { api, session, scans, connectivity, bus } = this.services;
    const current = session.load();
    // A paid visit is over, even when it is still stored: the QR opens a new purchase, and the
    // paid visit's receipt stays reachable from the menu until it expires (#292).
    const paid = current !== null && (await this.paidVisit(current));

    if (!fresh && current) {
      const sameStore = session.entryCode() === storeCode;
      if (sameStore && paid) {
        // Paid here: the receipt and a new purchase are the decision, not one silent path.
        bus.emit('demo-mode', shopperDemoMode(current.store));
        return { kind: 'resume', session: current, reason: 'paid' };
      }
      if (sameStore) {
        // Same store, open cart: the buyer is already where the QR takes them.
        bus.emit('demo-mode', shopperDemoMode(current.store));
        return { kind: 'scanner' };
      }
      if (!paid && current.cart.itemCount > 0) {
        // Another store's cart is not something this QR may throw away silently.
        bus.emit('demo-mode', shopperDemoMode(current.store));
        return { kind: 'resume', session: current, reason: 'other-store' };
      }
    }

    // Starting a new visit replaces a paid one: keep its receipt before the session id changes.
    if (current && paid) await this.keepReceipt(current.sessionId);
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

    return { kind: 'scanner' };
  }

  /** Whether the stored visit already paid, so re-entering must not offer "Seguir comprando". */
  private async paidVisit(current: SessionDto): Promise<boolean> {
    if (this.services.session.isPaid()) return true;
    // The local hint can be missing (payment finished on another tab): the API is the truth.
    if (current.cart.status !== 'locked') return false;
    const checkout = await this.services.api.getCheckout(current.sessionId);
    return checkout.ok && checkout.value.status === 'paid' && checkout.value.receiptId !== null;
  }

  /**
   * Keeps the paid visit's receipt on the device before its session is replaced by a new one:
   * the receipt's exit window can outlive the visit, and it is the shopper's proof to leave.
   */
  private async keepReceipt(sessionId: string): Promise<void> {
    const receipt = await this.services.api.getReceipt(sessionId);
    if (receipt.ok) this.services.session.rememberReceipt(sessionId, receipt.value.expiresAt);
    this.services.session.markCheckoutPaid();
  }
}
