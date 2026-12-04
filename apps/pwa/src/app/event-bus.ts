import type { CartDto } from '@al-tiro/contracts';
import type { ApiErrorCode } from '../services/api/shopper-api';
import type { DemoAudience } from '../services/demo-notice-preference';

/**
 * Application events. Screens talk to each other only through these (and the router), never by
 * importing each other (AGENTS.md §4.3).
 */
export interface AppEvents {
  /** The cart changed (scan, edit, offline scans synced). Carries the new cart. */
  'cart-changed': { readonly cart: CartDto };
  /** A scan sent later was refused (unknown product, expired session…). */
  'scan-rejected': { readonly barcode: string; readonly code: ApiErrorCode };
  /** A queued scan found the visit gone: the session was cleared and screens should end it (#195). */
  'session-ended': { readonly sessionId: string; readonly code: ApiErrorCode };
  'connectivity-changed': { readonly online: boolean };
  /** Whether an install button may be shown (see `InstallController`). */
  'install-availability-changed': { readonly available: boolean };
  /**
   * A screen learned from the API whether its store's payments are simulated (#213). The shell
   * shows or hides the demo-mode notice from this signal only (see `app/demo-mode.ts`).
   */
  'demo-mode': { readonly audience: DemoAudience; readonly simulated: boolean };
}

type Listener<T> = (detail: T) => void;

/** A small typed event bus on top of `EventTarget`. */
export class EventBus<Events extends object = AppEvents> {
  private readonly target = new EventTarget();

  on<K extends keyof Events & string>(type: K, listener: Listener<Events[K]>): () => void {
    const handler = (event: Event) => listener((event as CustomEvent<Events[K]>).detail);
    this.target.addEventListener(type, handler);
    return () => this.target.removeEventListener(type, handler);
  }

  emit<K extends keyof Events & string>(type: K, detail: Events[K]): void {
    this.target.dispatchEvent(new CustomEvent(type, { detail }));
  }
}
