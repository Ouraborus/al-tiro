/**
 * Port: is the device online? Payments need a live connection; scanning does not
 * (AGENTS.md §4.8). `navigator.onLine` can report "online" on a dead network, so callers also
 * treat failed requests as offline (see `ScanQueue`).
 */
export interface Connectivity {
  readonly online: boolean;
  /** Calls `listener` on every change. Returns the unsubscribe function. */
  subscribe(listener: (online: boolean) => void): () => void;
}

/** Adapter: the browser's `online` / `offline` events. */
export class BrowserConnectivity implements Connectivity {
  constructor(private readonly win: Window) {}

  get online(): boolean {
    return this.win.navigator.onLine;
  }

  subscribe(listener: (online: boolean) => void): () => void {
    const onOnline = () => listener(true);
    const onOffline = () => listener(false);
    this.win.addEventListener('online', onOnline);
    this.win.addEventListener('offline', onOffline);
    return () => {
      this.win.removeEventListener('online', onOnline);
      this.win.removeEventListener('offline', onOffline);
    };
  }
}

/** Adapter: switched by hand. For tests and demos. */
export class ManualConnectivity implements Connectivity {
  private readonly listeners = new Set<(online: boolean) => void>();

  constructor(private current = true) {}

  get online(): boolean {
    return this.current;
  }

  set(online: boolean): void {
    if (online === this.current) return;
    this.current = online;
    for (const listener of this.listeners) listener(online);
  }

  subscribe(listener: (online: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
