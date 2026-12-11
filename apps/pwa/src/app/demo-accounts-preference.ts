import type { KeyValueStore } from '../services/storage/key-value-store';

const KEY = 'demo-accounts-collapsed';

/**
 * Whether the floating demo accounts card of the login is collapsed (#383). Backed by the same
 * session store as `DemoNoticePreference`: the choice lasts for the browsing session only, so the
 * next visit starts again from the screen's width default. `null` means the visitor has not chosen.
 * Nothing personal is kept.
 */
export class DemoAccountsPreference {
  constructor(private readonly store: KeyValueStore) {}

  isCollapsed(): boolean | null {
    const raw = this.store.read(KEY);
    return typeof raw === 'boolean' ? raw : null;
  }

  setCollapsed(collapsed: boolean): void {
    this.store.write(KEY, collapsed);
  }
}
