import { describe, expect, it } from 'vitest';
import { Preferences } from './preferences';
import { MemoryStore } from './storage/key-value-store';

describe('Preferences', () => {
  it('remembers flags once and ignores junk', () => {
    const store = new MemoryStore();
    const preferences = new Preferences(store);
    expect(preferences.has('intro-seen')).toBe(false);
    preferences.set('intro-seen');
    preferences.set('intro-seen');
    expect(store.read('preferences')).toEqual(['intro-seen']);
    store.write('preferences', 'junk');
    expect(preferences.has('intro-seen')).toBe(false);
    store.write('preferences', [1, 'intro-seen']);
    expect(new Preferences(store).has('intro-seen')).toBe(true);
  });
});
