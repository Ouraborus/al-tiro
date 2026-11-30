import type { CartDto, SessionDto } from '@al-tiro/contracts';
import { Barcode } from '@al-tiro/domain';
import type { AppServices } from '../../app/composition-root';
import { changedLine, problemFor, type ScanResult, type UndoToken } from './scanner-state';

/** A product held in front of the camera is read many times per second: count it once. */
export const REPEAT_COOLDOWN_MS = 2_500;

/** The scanner screen's use of the app services. No DOM. */
export class ScannerService {
  private lastCode: { code: string; at: number } | null = null;
  private busy = false;

  constructor(
    private readonly services: AppServices,
    private readonly now: () => number = () => Date.now(),
  ) {}

  session(): SessionDto | null {
    return this.services.session.load();
  }

  cart(): CartDto | null {
    return this.session()?.cart ?? null;
  }

  /** Entry code of the visit, to send an expired visit back to its store's door. */
  entryCode(): string | null {
    return this.services.session.entryCode();
  }

  pending(): number {
    const session = this.session();
    return session ? this.services.scans.pending(session.sessionId) : 0;
  }

  /**
   * Adds the product behind `code`. Camera reads of the code just added are ignored for a
   * moment; typed codes are always taken (the shopper meant it).
   */
  async add(raw: string, source: 'camera' | 'manual'): Promise<ScanResult> {
    const session = this.session();
    if (!session) return { kind: 'problem', problem: 'expired' };

    const parsed = Barcode.parse(raw);
    if (!parsed.ok)
      return source === 'camera' ? { kind: 'ignored' } : { kind: 'problem', problem: 'invalid' };
    const code = parsed.value.value;

    if (source === 'camera') {
      if (this.busy) return { kind: 'ignored' };
      const at = this.now();
      if (this.lastCode?.code === code && at - this.lastCode.at < REPEAT_COOLDOWN_MS)
        return { kind: 'ignored' };
      this.lastCode = { code, at };
    }

    this.busy = true;
    try {
      const before = session.cart;
      const outcome = await this.services.scans.scan(session.sessionId, code);
      if (outcome.status === 'queued') return { kind: 'queued', pending: outcome.pending };
      if (outcome.status === 'rejected') return { kind: 'problem', problem: problemFor(outcome.code) };

      this.keep(outcome.cart);
      const changed = changedLine(before, outcome.cart);
      if (!changed) return { kind: 'problem', problem: 'unavailable' };
      const undo: UndoToken = {
        lineKey: changed.line.key,
        previousQuantity: changed.previousQuantity,
        name: changed.line.name,
      };
      return { kind: 'added', cart: outcome.cart, line: changed.line, undo };
    } finally {
      this.busy = false;
    }
  }

  /** Takes a scan back. Resolves to the new cart, or null if it could not be undone. */
  async undo(token: UndoToken): Promise<CartDto | null> {
    const session = this.session();
    if (!session) return null;
    const { api } = this.services;
    const result =
      token.previousQuantity === 0
        ? await api.removeItem(session.sessionId, token.lineKey)
        : await api.updateQuantity(session.sessionId, token.lineKey, token.previousQuantity);
    if (!result.ok) return null;
    this.keep(result.value);
    // Scanning the same product again right after undoing it is intentional.
    this.lastCode = null;
    return result.value;
  }

  private keep(cart: CartDto): void {
    this.services.session.saveCart(cart);
    this.services.bus.emit('cart-changed', { cart });
  }
}
