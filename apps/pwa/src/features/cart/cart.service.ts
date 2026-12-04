import type { CartDto, SessionDto } from '@al-tiro/contracts';
import { apiError, type AppError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import type { ApiResult } from '../../services/api/shopper-api';

export type CartChange =
  { readonly ok: true; readonly cart: CartDto } | { readonly ok: false; readonly error: AppError };

/** Where the cart stands after a read: the server's copy, the saved one, or a reason. */
export type CartRefresh =
  | { readonly kind: 'ok'; readonly cart: CartDto; readonly stale: boolean }
  | { readonly kind: 'expired' }
  | { readonly kind: 'failed'; readonly cart: CartDto; readonly error: AppError };

/** The cart screen's use of the app services. No DOM. */
export class CartService {
  constructor(private readonly services: AppServices) {}

  session(): SessionDto | null {
    return this.services.session.load();
  }

  entryCode(): string | null {
    return this.services.session.entryCode();
  }

  get online(): boolean {
    return this.services.connectivity.online;
  }

  pendingScans(): number {
    const session = this.session();
    return session ? this.services.scans.pending(session.sessionId) : 0;
  }

  /**
   * The cart from the server. Without signal it is the copy kept on the phone (`stale`), so the
   * shopper can always review what they carry. Scans made offline are sent first.
   */
  async refresh(): Promise<CartRefresh> {
    const session = this.session();
    if (!session) return { kind: 'expired' };
    if (!this.online) return { kind: 'ok', cart: session.cart, stale: true };
    if (this.pendingScans() > 0) await this.services.scans.flush();

    const result = await this.services.api.getCart(session.sessionId);
    if (result.ok) {
      this.keep(result.value);
      return { kind: 'ok', cart: result.value, stale: false };
    }
    const error = apiError(result.error, result.status, result);
    if (error.kind === 'expired-visit') {
      // The visit ended: its queued scans will never apply, so stop retrying them (#195).
      this.services.scans.discard(session.sessionId);
      return { kind: 'expired' };
    }
    // The shopper can still review the cart kept on the phone while the reason is shown.
    return { kind: 'failed', cart: this.session()?.cart ?? session.cart, error };
  }

  setQuantity(lineKey: string, quantity: number): Promise<CartChange> {
    return this.change((id) => this.services.api.updateQuantity(id, lineKey, quantity));
  }

  remove(lineKey: string): Promise<CartChange> {
    return this.change((id) => this.services.api.removeItem(id, lineKey));
  }

  private async change(call: (sessionId: string) => Promise<ApiResult<CartDto>>): Promise<CartChange> {
    const session = this.session();
    if (!session) return { ok: false, error: apiError('session-expired') };
    if (!this.online) return { ok: false, error: apiError('network-unavailable') };
    const result = await call(session.sessionId);
    if (!result.ok) return { ok: false, error: apiError(result.error, result.status, result) };
    this.keep(result.value);
    return { ok: true, cart: result.value };
  }

  private keep(cart: CartDto): void {
    this.services.session.saveCart(cart);
    this.services.bus.emit('cart-changed', { cart });
  }
}
