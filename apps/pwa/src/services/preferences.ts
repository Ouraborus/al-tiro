import type { KeyValueStore } from './storage/key-value-store';

/** Things the app remembers about this device between visits. Nothing personal. */
export type PreferenceFlag =
  /** The shopper has already seen how Al Tiro works. */
  'intro-seen';

const KEY = 'preferences';

export class Preferences {
  constructor(private readonly store: KeyValueStore) {}

  has(flag: PreferenceFlag): boolean {
    return this.read().includes(flag);
  }

  set(flag: PreferenceFlag): void {
    if (!this.has(flag)) this.store.write(KEY, [...this.read(), flag]);
  }

  private read(): string[] {
    const raw = this.store.read(KEY);
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
  }
}
