import type { KeyValueStore } from '../services/storage/key-value-store';

const KEY = 'demo-accounts-collapsed';

/**
 * Whether the demo accounts card of the login is collapsed (#383, #399). Backed by the same session
 * store as `DemoNoticePreference`: the choice lasts for the browsing session only, so the next visit
 * starts from the open-by-default card again. `null` means the visitor has not chosen. Nothing
 * personal is kept.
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
