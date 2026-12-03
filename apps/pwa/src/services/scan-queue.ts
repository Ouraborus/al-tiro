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

export interface FlushReport {
  /** Scans the API accepted, in order. */
  readonly synced: number;
  /** Scans the API refused for good (unknown product, expired session…). */
  readonly rejected: readonly ({ readonly barcode: string } & ScanRejection)[];
  /** Cart after the last accepted scan. */
  readonly cart: CartDto | null;
  /** Scans still waiting because the connection dropped again. */
  readonly remaining: number;
}

export interface ScanQueueDependencies {
  readonly api: ShopperApi;
  readonly store: KeyValueStore;
  readonly connectivity: Connectivity;
  readonly now?: () => Date;
  readonly newId?: () => string;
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
    // Keep the shopper's order: while older scans wait, new ones wait behind them.
    if (!this.deps.connectivity.online || this.pending(sessionId) > 0) {
      const pending = this.enqueue(sessionId, barcode);
      if (this.deps.connectivity.online) void this.flush();
      return { status: 'queued', pending };
    }
    const result = await this.deps.api.scanItem(sessionId, barcode);
    if (result.ok) return { status: 'added', cart: result.value };
    if (isTransient(result.error)) return { status: 'queued', pending: this.enqueue(sessionId, barcode) };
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

  private async drain(): Promise<FlushReport> {
    let synced = 0;
    let cart: CartDto | null = null;
    const rejected: ({ barcode: string } & ScanRejection)[] = [];

    for (;;) {
      const [next] = this.read();
      if (!next || !this.deps.connectivity.online) break;
      const result = await this.deps.api.scanItem(next.sessionId, next.barcode);
      if (!result.ok && isTransient(result.error)) break;
      this.write(this.read().filter((s) => s.id !== next.id));
      if (result.ok) {
        synced += 1;
        cart = result.value;
      } else {
        rejected.push({
          barcode: next.barcode,
          code: result.error,
          requestId: result.requestId ?? null,
          retryAfterSeconds: result.retryAfterSeconds ?? null,
        });
      }
    }
    return { synced, rejected, cart, remaining: this.pending() };
  }

  private enqueue(sessionId: string, barcode: string): number {
    const scan: QueuedScan = { id: this.newId(), sessionId, barcode, queuedAt: this.now().toISOString() };
    this.write([...this.read(), scan]);
    return this.pending(sessionId);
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

/** `crypto.randomUUID` only exists in secure contexts (not on `http://192.168…` during dev). */
const randomId = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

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
