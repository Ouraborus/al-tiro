import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../services/storage/key-value-store';
import { DemoAccountsPreference } from './demo-accounts-preference';

describe('demo accounts preference (#383)', () => {
  it('has no choice until the visitor makes one', () => {
    const preference = new DemoAccountsPreference(new MemoryStore());
    expect(preference.isCollapsed()).toBeNull();
  });

  it('remembers a collapse and an expansion for the session', () => {
    const store = new MemoryStore();
    const preference = new DemoAccountsPreference(store);
    preference.setCollapsed(true);
    expect(preference.isCollapsed()).toBe(true);
    preference.setCollapsed(false);
    expect(preference.isCollapsed()).toBe(false);
    // A new view over the same session store reads the same choice.
    expect(new DemoAccountsPreference(store).isCollapsed()).toBe(false);
  });

  it('ignores a value the app did not write', () => {
    const store = new MemoryStore();
    store.write('demo-accounts-collapsed', 'yes');
    expect(new DemoAccountsPreference(store).isCollapsed()).toBeNull();
  });
});
