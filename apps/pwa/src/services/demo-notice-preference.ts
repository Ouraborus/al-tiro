import type { KeyValueStore } from './storage/key-value-store';

/** Who the demo-mode notice speaks to: the two sides see different copy. */
export type DemoAudience = 'shopper' | 'merchant';

const KEY = 'demo-notice-collapsed';

/**
 * Whether the demo-mode notice is collapsed to its chip, per audience. Backed by a session store
 * (`sessionStorage`): a collapse lasts for the browsing session only, so the next visit shows the
 * full notice again. Nothing personal is kept.
 */
export class DemoNoticePreference {
  constructor(private readonly store: KeyValueStore) {}

  isCollapsed(audience: DemoAudience): boolean {
    return this.read().includes(audience);
  }

  setCollapsed(audience: DemoAudience, collapsed: boolean): void {
    const others = this.read().filter((value) => value !== audience);
    this.store.write(KEY, collapsed ? [...others, audience] : others);
  }

  private read(): DemoAudience[] {
    const raw = this.store.read(KEY);
    return Array.isArray(raw)
      ? raw.filter((value): value is DemoAudience => value === 'shopper' || value === 'merchant')
      : [];
  }
}
