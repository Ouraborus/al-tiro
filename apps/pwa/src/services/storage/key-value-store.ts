/**
 * Port: small, synchronous key-value persistence for client state (current session, offline
 * scan queue). Values are JSON. Readers validate what they read: storage is user-editable and
 * may hold data written by an older version of the app.
 */
export interface KeyValueStore {
  read(key: string): unknown;
  write(key: string, value: unknown): void;
  remove(key: string): void;
}

/**
 * Adapter: a Web Storage area, namespaced. Never throws: storage can be full, disabled (private
 * mode) or corrupted; the app then behaves as if nothing was stored.
 */
export class LocalStorageStore implements KeyValueStore {
  constructor(
    private readonly storage: Storage | null,
    private readonly namespace = 'al-tiro',
  ) {}

  /** `localStorage` when the browser allows it, otherwise `null` (memory-only behaviour). */
  static fromWindow(win: Window): LocalStorageStore {
    try {
      return new LocalStorageStore(win.localStorage);
    } catch {
      return new LocalStorageStore(null);
    }
  }

  /**
   * `sessionStorage`: cleared when the tab closes. Used for credentials that must not outlive the
   * tab they were entered in, such as the staff token.
   */
  static fromSession(win: Window): LocalStorageStore {
    try {
      return new LocalStorageStore(win.sessionStorage, 'al-tiro-staff');
    } catch {
      return new LocalStorageStore(null);
    }
  }

  read(key: string): unknown {
    try {
      const raw = this.storage?.getItem(this.key(key));
      return raw == null ? null : (JSON.parse(raw) as unknown);
    } catch {
      return null;
    }
  }

  write(key: string, value: unknown): void {
    try {
      this.storage?.setItem(this.key(key), JSON.stringify(value));
    } catch {
      // Quota exceeded or storage disabled: keep working without persistence.
    }
  }

  remove(key: string): void {
    try {
      this.storage?.removeItem(this.key(key));
    } catch {
      // Same as above.
    }
  }

  private key(key: string): string {
    return `${this.namespace}:${key}`;
  }
}

/** Adapter: in memory. For tests and for browsers where storage is unavailable. */
export class MemoryStore implements KeyValueStore {
  private readonly values = new Map<string, string>();

  read(key: string): unknown {
    const raw = this.values.get(key);
    return raw === undefined ? null : (JSON.parse(raw) as unknown);
  }

  write(key: string, value: unknown): void {
    this.values.set(key, JSON.stringify(value));
  }

  remove(key: string): void {
    this.values.delete(key);
  }
}
