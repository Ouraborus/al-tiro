import { err, ok, type Checkout, type Clock, type Receipt, type SessionId } from '@al-tiro/domain';
import type { Repositories } from '../../ports/repositories/index.js';
import type { ReceiptQr, ReceiptQrService } from '../../services/receipt-qr-service.js';
import type { AppResult } from '../app-result.js';

export interface ShopperReceiptDependencies {
  readonly repos: Repositories;
  readonly qr: ReceiptQrService;
  readonly clock: Clock;
}

/** The shopper's view of their checkout and digital receipt. */
export class ShopperReceipt {
  constructor(private readonly deps: ShopperReceiptDependencies) {}

  async checkout(sessionId: SessionId): Promise<AppResult<{ checkout: Checkout; receipt: Receipt | null }>> {
    if (!(await this.deps.repos.sessions.findById(sessionId))) return err('session-not-found');
    const checkout = await this.deps.repos.checkouts.findLatestBySessionId(sessionId);
    if (!checkout) return err('checkout-not-found');
    return ok({ checkout, receipt: await this.deps.repos.receipts.findByCheckoutId(checkout.id) });
  }

  async receipt(sessionId: SessionId): Promise<AppResult<{ receipt: Receipt; checkout: Checkout }>> {
    const current = await this.checkout(sessionId);
    if (!current.ok) return current.error === 'checkout-not-found' ? err('receipt-not-ready') : current;
    const { checkout, receipt } = current.value;
    return receipt ? ok({ receipt, checkout }) : err('receipt-not-ready');
  }

  async qr(sessionId: SessionId): Promise<AppResult<ReceiptQr>> {
    const current = await this.receipt(sessionId);
    if (!current.ok) return current;
    const now = this.deps.clock.now();
    // Past its exit window, a receipt has no live pass: the PWA shows "venció" instead of
    // rotating a QR that staff can only read as a screenshot (#299).
    if (current.value.receipt.expiresAt <= now) return err('receipt-expired');
    return ok(this.deps.qr.issue(current.value.receipt, now));
  }
}
