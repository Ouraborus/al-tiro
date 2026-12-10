import { CartDto, SessionDto } from '@al-tiro/contracts';
import type { KeyValueStore } from './storage/key-value-store';

const KEY = 'session';
const SNAPSHOT_KEY = 'cart-snapshot';
const ENTRY_KEY = 'session-entry';
const PAYMENT_KEY = 'session-payment';
const PAID_KEY = 'session-paid';
const RECEIPT_KEY = 'last-receipt';

/**
 * The open cart as the device last saw it (#343): what `/carrito` paints before the API answers,
 * so a reload or a lost connection never shows an empty cart. Server answers always replace it.
 */
export interface CartSnapshot {
  /** The store it belongs to, read from the same session: never sent or priced by the device. */
  readonly storeName: string;
  /** Validated against `CartDto`: a user-edited snapshot is ignored, never rendered. */
  readonly cart: CartDto;
  /** When the device saved it (ISO instant). */
  readonly updatedAt: string;
}

/** The paid visit whose receipt stays reachable after a new one starts (#292). */
export interface RememberedReceipt {
  readonly sessionId: string;
  /** The receipt's own expiry; `null` when only the API can decide (e.g. read failed). */
  readonly expiresAt: string | null;
}

/**
 * The shopper's current visit, kept on the device so a reload, a lost connection or a closed
 * tab does not lose the cart. The last known cart is what the shopper sees while offline.
 * The session id is a bearer credential: it lives only here and in API calls, never in URLs.
 *
 * A paid visit outlives its role as "current visit": its session id is the receipt's only
 * credential, so it is remembered until the receipt expires (#292).
 */
/**
 * A stored visit may have been written by an earlier build. The only additive change so far is
 * the demo discount (#330), which made `discounts` and `payableCentavos` required in `CartDto`;
 * an older cart is upgraded to the current shape before the strict wire schema validates it.
 */
function upgradeStoredSession(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  const session = raw as { readonly cart?: unknown };
  if (typeof session.cart !== 'object' || session.cart === null) return raw;
  const cart = session.cart as {
    readonly totalCentavos?: unknown;
    readonly discounts?: unknown;
    readonly payableCentavos?: unknown;
  };
  if (cart.discounts !== undefined && cart.payableCentavos !== undefined) return raw;
  return {
    ...session,
    cart: {
      ...cart,
      ...(cart.discounts === undefined ? { discounts: [] } : {}),
      ...(cart.payableCentavos === undefined ? { payableCentavos: cart.totalCentavos } : {}),
    },
  };
}

export class ShopperSessionStore {
  constructor(
    private readonly store: KeyValueStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The stored session, or `null` if there is none, it is unreadable, or it has expired. */
  load(): SessionDto | null {
    const current = this.stored();
    if (!current) return null;
    if (new Date(current.expiresAt) <= this.now()) {
      // The visit is over, but a paid one keeps its receipt: the API still serves it.
      if (this.store.read(PAID_KEY) === current.sessionId) {
        this.rememberReceipt(current.sessionId, null);
      }
      this.forgetVisit();
      return null;
    }
    return current;
  }

  /**
   * Stores the visit. `entryCode` is the code of the store QR it started from, so scanning the
   * same QR again resumes the visit instead of opening a new, empty cart.
   */
  save(session: SessionDto, entryCode?: string): void {
    this.store.write(KEY, session);
    if (entryCode !== undefined) this.store.write(ENTRY_KEY, entryCode);
  }

  /** Entry code of the stored visit, if it is still active. */
  entryCode(): string | null {
    if (!this.load()) return null;
    const code = this.store.read(ENTRY_KEY);
    return typeof code === 'string' ? code : null;
  }

  /**
   * Keeps the latest cart of the current session. Ignored if there is no session.
   *
   * Every successful cart response arrives here, so the snapshot is written at the same time as
   * the session: a reopened app paints it immediately and reconciles with the server (#343).
   */
  saveCart(cart: CartDto): void {
    const current = this.load();
    if (!current || !CartDto.safeParse(cart).success) return;
    this.save({ ...current, cart });
    const snapshot: CartSnapshot = {
      storeName: current.store.name,
      cart,
      updatedAt: this.now().toISOString(),
    };
    this.store.write(SNAPSHOT_KEY, snapshot);
  }

  /**
   * The open cart kept on the device, or `null` when there is none or it is unreadable. It is a
   * snapshot for an instant paint, never the price of record: the API's cart replaces it.
   */
  cartSnapshot(): CartSnapshot | null {
    const raw = this.store.read(SNAPSHOT_KEY);
    if (typeof raw !== 'object' || raw === null) return null;
    const candidate = raw as { storeName?: unknown; cart?: unknown; updatedAt?: unknown };
    if (typeof candidate.storeName !== 'string' || typeof candidate.updatedAt !== 'string') return null;
    const cart = CartDto.safeParse(candidate.cart);
    if (!cart.success) return null;
    return { storeName: candidate.storeName, cart: cart.data, updatedAt: candidate.updatedAt };
  }

  /**
   * A CoDi request exists for the active visit. It lets the receipt screen ask for the receipt
   * only when a payment was actually started, instead of probing for one on every visit and
   * logging the expected 409 (#259). Scoped to the session id: a new visit starts without it.
   */
  markPaymentRequested(): void {
    const current = this.load();
    if (current) this.store.write(PAYMENT_KEY, current.sessionId);
  }

  /** Whether the active visit has started a payment (the receipt may exist or still be pending). */
  hasPaymentRequested(): boolean {
    const current = this.load();
    return current !== null && this.store.read(PAYMENT_KEY) === current.sessionId;
  }

  /**
   * The bank confirmed the payment: the visit's receipt is now the thing to protect (#292).
   * The open cart stops being the shopper's work in progress, so its snapshot is cleared: the
   * purchase is read from "Mis compras", never from a stale device copy (#343).
   */
  markCheckoutPaid(): void {
    const current = this.load();
    if (!current) return;
    this.store.write(PAID_KEY, current.sessionId);
    this.store.remove(SNAPSHOT_KEY);
  }

  /** Whether the stored visit is paid and complete. Scoped to the session id, like the hints. */
  isPaid(): boolean {
    const current = this.stored();
    return current !== null && this.store.read(PAID_KEY) === current.sessionId;
  }

  /**
   * Forgets the visit the API declared gone, unless it is paid: a paid visit is completed, and
   * its session id is what opens the receipt. Only an explicit action (sign out, a new purchase)
   * clears a paid visit (#292). The remembered receipt of an earlier, paid visit is never touched
   * here: this visit ending says nothing about that one.
   */
  clearIfUnpaid(sessionId: string): void {
    const current = this.load();
    if (!current || current.sessionId !== sessionId) return;
    if (this.isPaid()) return;
    this.forgetVisit();
  }

  /** Remembers the receipt of a paid visit until it expires, across a new purchase. */
  rememberReceipt(sessionId: string, expiresAt: string | null): void {
    const receipt: RememberedReceipt = { sessionId, expiresAt };
    this.store.write(RECEIPT_KEY, receipt);
  }

  /** The last paid receipt still valid, or `null` when there is none or it expired. */
  lastReceipt(): RememberedReceipt | null {
    const raw = this.store.read(RECEIPT_KEY);
    if (typeof raw !== 'object' || raw === null) return null;
    const receipt = raw as Partial<RememberedReceipt>;
    if (typeof receipt.sessionId !== 'string') return null;
    if (receipt.expiresAt !== null && typeof receipt.expiresAt !== 'string') return null;
    if (receipt.expiresAt !== null && new Date(receipt.expiresAt) <= this.now()) {
      this.store.remove(RECEIPT_KEY);
      return null;
    }
    return { sessionId: receipt.sessionId, expiresAt: receipt.expiresAt };
  }

  clear(): void {
    this.forgetVisit();
    this.store.remove(RECEIPT_KEY);
  }

  /** The parsed snapshot, without the expiry rule (that is `load`'s job). */
  private stored(): SessionDto | null {
    // A visit stored by a build that predates the demo discount (#330) has no
    // `discounts`/`payableCentavos` in its cart. Upgrading it here, instead of loosening the wire
    // schema, keeps the API contract strict while a shopper's cart survives the deploy.
    const parsed = SessionDto.safeParse(upgradeStoredSession(this.store.read(KEY)));
    return parsed.success ? parsed.data : null;
  }

  /** Removes everything about the current visit but keeps the last receipt. */
  private forgetVisit(): void {
    this.store.remove(KEY);
    this.store.remove(SNAPSHOT_KEY);
    this.store.remove(ENTRY_KEY);
    this.store.remove(PAYMENT_KEY);
    this.store.remove(PAID_KEY);
  }
}
