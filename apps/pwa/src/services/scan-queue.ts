import type { CartDto } from '@al-tiro/contracts';
import { isTransient, type ApiErrorCode, type ShopperApi } from './api/shopper-api';
import type { Connectivity } from './connectivity';
import type { KeyValueStore } from './storage/key-value-store';

const KEY = 'scan-queue';

export interface QueuedScan {
  readonly id: string;
  readonly sessionId: string;
  readonly barcode: string;
  readonly queuedAt: string;
}

/** What a rejected scan keeps from the response, so the screen can show a reference (#171). */
export interface ScanRejection {
  readonly code: ApiErrorCode;
  readonly requestId: string | null;
  readonly retryAfterSeconds: number | null;
}

export type ScanOutcome =
  | { readonly status: 'added'; readonly cart: CartDto }
  | { readonly status: 'queued'; readonly pending: number }
  | { readonly status: 'rejected'; readonly rejection: ScanRejection };

export interface EndedSession {
  readonly sessionId: string;
  /** What the API answered: `session-expired` or `session-not-found` (never `visit-completed`). */
  readonly code: ApiErrorCode;
  /** Queued scans dropped, including the one the flush was sending. */
  readonly discarded: number;
}

export interface FlushReport {
  /** Scans the API accepted, in order. */
  readonly synced: number;
  /** Scans the API refused for good (unknown product, expired session…). */
  readonly rejected: readonly ({ readonly barcode: string } & ScanRejection)[];
  /** Cart after the last accepted scan. */
  readonly cart: CartDto | null;
  /** Scans still waiting because the connection dropped again. */
  readonly remaining: number;
  /** Visits the API reported gone: their queues were dropped instead of retried (#195). */
  readonly ended: readonly EndedSession[];
}

export interface ScanQueueDependencies {
  readonly api: ShopperApi;
  readonly store: KeyValueStore;
  readonly connectivity: Connectivity;
  readonly now?: () => Date;
  readonly newId?: () => string;
  /** Called when the API says a visit is over, so the app can forget the dead session (#195). */
  readonly onSessionEnded?: (sessionId: string) => void;
}

/**
 * Scanning keeps working with a weak signal (AGENTS.md §4.8). A scan goes straight to the API
 * when it can; if the device is offline or the request fails in transit, it is stored on the
 * device and sent, in order, as soon as the connection returns. Paying never goes through here:
 * it needs a live connection by design.
 */
export class ScanQueue {
  private flushing: Promise<FlushReport> | null = null;
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(private readonly deps: ScanQueueDependencies) {
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? randomId;
  }

  async scan(sessionId: string, barcode: string): Promise<ScanOutcome> {
    // Generated when the shopper scans, not when the request is sent (#183): if the response is
    // lost, the queued retry carries the same id and the API applies the scan only once.
    const scanId = this.newId();
    // Keep the shopper's order: while older scans wait, new ones wait behind them.
    if (!this.deps.connectivity.online || this.pending(sessionId) > 0) {
      const pending = this.enqueue(sessionId, barcode, scanId);
      if (this.deps.connectivity.online) void this.flush();
      return { status: 'queued', pending };
    }
    // Write-ahead: the pending scan (with its id) is on the device before the request leaves, so
    // closing or reloading the app during the request retries it later instead of losing it.
    this.enqueue(sessionId, barcode, scanId);
    const result = await this.deps.api.scanItem(sessionId, barcode, scanId);
    if (result.ok) {
      this.remove(scanId);
      return { status: 'added', cart: result.value };
    }
    // A transient failure keeps the entry for the retry that will carry the same id.
    if (isTransient(result.error)) return { status: 'queued', pending: this.pending(sessionId) };
    this.remove(scanId);
    // A dead session never revives: drop what waited behind it and let the app forget the visit.
    // A paid visit is not dead (#292): its scans are dropped, but the visit keeps its receipt.
    if (isSessionGone(result.error)) this.endSession(sessionId);
    else if (result.error === 'visit-completed') this.discard(sessionId);
    return {
      status: 'rejected',
      rejection: {
        code: result.error,
        requestId: result.requestId ?? null,
        retryAfterSeconds: result.retryAfterSeconds ?? null,
      },
    };
  }

  pending(sessionId?: string): number {
    const queue = this.read();
    return sessionId === undefined ? queue.length : queue.filter((s) => s.sessionId === sessionId).length;
  }

  /** Sends waiting scans in order. Concurrent calls share one run. */
  flush(): Promise<FlushReport> {
    this.flushing ??= this.drain().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  /**
   * Flushes whenever the connection comes back (and once now, for scans left by an earlier
   * visit). `onReport` hears about every run that did something. Returns the stop function.
   */
  start(onReport: (report: FlushReport) => void): () => void {
    const run = () => {
      void this.flush().then((report) => {
        if (report.synced > 0 || report.rejected.length > 0) onReport(report);
      });
    };
    const unsubscribe = this.deps.connectivity.subscribe((online) => {
      if (online) run();
    });
    if (this.deps.connectivity.online && this.pending() > 0) run();
    return unsubscribe;
  }

  /** Forgets the waiting scans of a session (it ended or expired). */
  discard(sessionId: string): void {
    this.write(this.read().filter((s) => s.sessionId !== sessionId));
  }

  /**
   * Forgets every waiting scan, whatever visit it belonged to. Signing out leaves nothing behind
   * for the next person on a shared phone (#195); a new account's scans start from an empty queue.
   */
  clear(): void {
    this.write([]);
  }

  /** Drops a visit the API declared gone and tells the app, so no scan is retried forever (#195). */
  private endSession(sessionId: string): void {
    this.discard(sessionId);
    this.deps.onSessionEnded?.(sessionId);
  }

  private async drain(): Promise<FlushReport> {
    let synced = 0;
    let cart: CartDto | null = null;
    const rejected: ({ barcode: string } & ScanRejection)[] = [];
    const ended: EndedSession[] = [];

    for (;;) {
      const queue = this.read();
      const next = queue[0];
      if (!next || !this.deps.connectivity.online) break;
      const scanId = this.scanIdFor(next, queue);
      const result = await this.deps.api.scanItem(next.sessionId, next.barcode, scanId);
      if (!result.ok && isTransient(result.error)) break;
      this.write(this.read().filter((s) => s.id !== scanId));
      if (result.ok) {
        synced += 1;
        cart = result.value;
      } else if (isSessionGone(result.error)) {
        const waiting = this.pending(next.sessionId);
        rejected.push({
          barcode: next.barcode,
          code: result.error,
          requestId: result.requestId ?? null,
          retryAfterSeconds: result.retryAfterSeconds ?? null,
        });
        // The visit died while scans waited: drop the rest of its queue, not one item per run.
        this.endSession(next.sessionId);
        ended.push({ sessionId: next.sessionId, code: result.error, discarded: waiting + 1 });
      } else if (result.error === 'visit-completed') {
        // The visit was paid while scans waited: they can never apply to its frozen cart, but the
        // visit is not gone and its receipt must stay reachable, so it is not reported as ended
        // nor as a rejected product (#292).
        this.discard(next.sessionId);
      } else {
        rejected.push({
          barcode: next.barcode,
          code: result.error,
          requestId: result.requestId ?? null,
          retryAfterSeconds: result.retryAfterSeconds ?? null,
        });
      }
    }
    return { synced, rejected, cart, remaining: this.pending(), ended };
  }

  /** Drops one queued scan once its outcome is definitive (accepted or rejected for good). */
  private remove(id: string): void {
    this.write(this.read().filter((s) => s.id !== id));
  }

  private enqueue(sessionId: string, barcode: string, id: string): number {
    const scan: QueuedScan = { id, sessionId, barcode, queuedAt: this.now().toISOString() };
    this.write([...this.read(), scan]);
    return this.pending(sessionId);
  }

  /**
   * The id a queued scan is sent with. Entries written by a client before #183 may carry an id
   * that is not a UUID: give them one and persist it *before* the request, so a lost response
   * can be retried with the same id.
   */
  private scanIdFor(next: QueuedScan, queue: readonly QueuedScan[]): string {
    if (SCAN_ID.test(next.id)) return next.id;
    const scanId = this.newId();
    this.write([{ ...next, id: scanId }, ...queue.slice(1)]);
    return scanId;
  }

  private read(): QueuedScan[] {
    const raw = this.deps.store.read(KEY);
    return Array.isArray(raw) ? raw.filter(isQueuedScan) : [];
  }

  private write(queue: readonly QueuedScan[]): void {
    if (queue.length === 0) this.deps.store.remove(KEY);
    else this.deps.store.write(KEY, queue);
  }
}

/** Session failures the API will never recover from: retrying them only burns the queue. */
const isSessionGone = (code: ApiErrorCode): boolean =>
  code === 'session-expired' || code === 'session-not-found';

/** The contract requires a UUID v4 for `scanId` (#183). */
const SCAN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * A UUID v4 for a scan. `crypto.randomUUID` only exists in secure contexts (not on
 * `http://192.168…` during dev), so fall back to building one from the available randomness:
 * the API validates the format, and a non-UUID id would be rejected as `validation-failed`.
 */
const randomId = (): string => {
  const crypto = globalThis.crypto;
  if (crypto?.randomUUID) return crypto.randomUUID();
  // Insecure dev origin: build a UUID v4 from Math.random so the contract still accepts it.
  const hex = (length: number): string =>
    Array.from({ length }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const variant = ['8', '9', 'a', 'b'][Math.floor(Math.random() * 4)] ?? '8';
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
};

const isQueuedScan = (value: unknown): value is QueuedScan => {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['id'] === 'string' &&
    typeof v['sessionId'] === 'string' &&
    typeof v['barcode'] === 'string' &&
    typeof v['queuedAt'] === 'string'
  );
};
