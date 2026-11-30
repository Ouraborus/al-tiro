import type { CartDto, SessionDto } from '@al-tiro/contracts';
import type { AppServices } from '../../app/composition-root';
import type { ApiErrorCode, ApiResult } from '../../services/api/shopper-api';

export type CartProblem = 'expired' | 'offline' | 'locked' | 'unavailable';

export type CartChange =
  { readonly ok: true; readonly cart: CartDto } | { readonly ok: false; readonly problem: CartProblem };

const problemFor = (code: ApiErrorCode): CartProblem => {
  if (code === 'session-expired' || code === 'session-not-found') return 'expired';
  if (code === 'network-unavailable') return 'offline';
  if (code === 'cart-locked') return 'locked';
  return 'unavailable';
};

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
  async refresh(): Promise<
    { readonly cart: CartDto; readonly stale: boolean } | { readonly problem: 'expired' }
  > {
    const session = this.session();
    if (!session) return { problem: 'expired' };
    if (!this.online) return { cart: session.cart, stale: true };
    if (this.pendingScans() > 0) await this.services.scans.flush();

    const result = await this.services.api.getCart(session.sessionId);
    if (result.ok) {
      this.keep(result.value);
      return { cart: result.value, stale: false };
    }
    if (problemFor(result.error) === 'expired') return { problem: 'expired' };
    return { cart: this.session()?.cart ?? session.cart, stale: true };
  }

  setQuantity(lineKey: string, quantity: number): Promise<CartChange> {
    return this.change((id) => this.services.api.updateQuantity(id, lineKey, quantity));
  }

  remove(lineKey: string): Promise<CartChange> {
    return this.change((id) => this.services.api.removeItem(id, lineKey));
  }

  private async change(call: (sessionId: string) => Promise<ApiResult<CartDto>>): Promise<CartChange> {
    const session = this.session();
    if (!session) return { ok: false, problem: 'expired' };
    if (!this.online) return { ok: false, problem: 'offline' };
    const result = await call(session.sessionId);
    if (!result.ok) return { ok: false, problem: problemFor(result.error) };
    this.keep(result.value);
    return { ok: true, cart: result.value };
  }

  private keep(cart: CartDto): void {
    this.services.session.saveCart(cart);
    this.services.bus.emit('cart-changed', { cart });
  }
}
