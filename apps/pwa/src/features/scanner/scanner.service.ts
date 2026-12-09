import type { CartDto, SessionDto } from '@al-tiro/contracts';
import { Barcode } from '@al-tiro/domain';
import { apiError, appError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import { changedLine, type ScanResult, type UndoResult, type UndoToken } from './scanner-state';

/**
 * How long a code has to stay out of the camera before it counts again. Frames arrive every
 * ~120 ms, so a short blur (a blink, a reflection) must not unlock the code.
 */
export const CODE_RELEASE_MS = 700;

interface SeenCode {
  readonly code: string;
  lastSeenAt: number;
  /** Already added (or already failed) while it stays in front of the camera. */
  counted: boolean;
}

/** The scanner screen's use of the app services. No DOM. */
export class ScannerService {
  private seen: SeenCode | null = null;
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
   * Records what the current camera frame shows: the code, or `null` when there is none.
   * A code counts once per stay in front of the lens: nothing is added again until it leaves
   * the camera and comes back. Call this for every frame, before `add`.
   */
  observe(code: string | null): void {
    const at = this.now();
    if (code === null) {
      if (this.seen && at - this.seen.lastSeenAt >= CODE_RELEASE_MS) this.seen = null;
      return;
    }
    if (this.seen?.code === code) {
      this.seen.lastSeenAt = at;
      return;
    }
    this.seen = { code, lastSeenAt: at, counted: false };
  }

  /**
   * Adds the product behind `code`. A camera read only counts once while the code stays in
   * view; typed codes are always taken (the shopper meant it).
   */
  async add(raw: string, source: 'camera' | 'manual'): Promise<ScanResult> {
    const session = this.session();
    if (!session) return { kind: 'problem', error: apiError('session-expired') };

    const parsed = Barcode.parse(raw);
    if (!parsed.ok) {
      return source === 'camera'
        ? { kind: 'ignored' }
        : { kind: 'problem', error: appError({ kind: 'invalid-input', code: 'invalid-barcode' }) };
    }
    const code = parsed.value.value;

    if (source === 'camera') {
      if (this.busy) return { kind: 'ignored' };
      const seen = this.seen;
      if (seen?.code !== code || seen.counted) return { kind: 'ignored' };
      seen.counted = true;
    }

    this.busy = true;
    try {
      const before = session.cart;
      const outcome = await this.services.scans.scan(session.sessionId, code);
      if (outcome.status === 'queued') return { kind: 'queued', pending: outcome.pending };
      if (outcome.status === 'rejected') {
        return { kind: 'problem', error: apiError(outcome.rejection.code, 0, outcome.rejection) };
      }

      this.keep(outcome.cart);
      const changed = changedLine(before, outcome.cart);
      if (!changed) return { kind: 'problem', error: apiError('invalid-response') };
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

  /**
   * Takes a scan back. Resolves to the new cart, or the reason it could not be undone (#306):
   * the caller must tell the shopper, never fail silently.
   */
  async undo(token: UndoToken): Promise<UndoResult> {
    const session = this.session();
    if (!session) return { ok: false, error: apiError('session-expired') };
    // Offline the request never leaves the phone; the item stays in the cart until it can be
    // removed, so answer the reason instead of a request that is guaranteed to fail.
    if (!this.services.connectivity.online) {
      return { ok: false, error: apiError('network-unavailable') };
    }
    const { api } = this.services;
    const result =
      token.previousQuantity === 0
        ? await api.removeItem(session.sessionId, token.lineKey)
        : await api.updateQuantity(session.sessionId, token.lineKey, token.previousQuantity);
    if (!result.ok) return { ok: false, error: apiError(result.error, result.status, result) };
    this.keep(result.value);
    // The code stays "counted" while it is still in front of the camera: lifting the phone and
    // pointing again is what makes it scannable, not tapping undo.
    return { ok: true, value: result.value };
  }

  private keep(cart: CartDto): void {
    this.services.session.saveCart(cart);
    this.services.bus.emit('cart-changed', { cart });
  }
}
