import { describe, expect, it } from 'vitest';
import { LocalStorageStore, MemoryStore, type KeyValueStore } from './key-value-store';

const contract = (name: string, make: () => KeyValueStore) =>
  describe(`KeyValueStore contract: ${name}`, () => {
    it('round-trips JSON values and removes them', () => {
      const store = make();
      expect(store.read('k')).toBeNull();
      store.write('k', { a: [1, 'b'] });
      expect(store.read('k')).toEqual({ a: [1, 'b'] });
      store.remove('k');
      expect(store.read('k')).toBeNull();
    });
  });

contract('MemoryStore', () => new MemoryStore());
contract('LocalStorageStore', () => {
  localStorage.clear();
  return LocalStorageStore.fromWindow(window);
});

describe('LocalStorageStore', () => {
  it('namespaces keys and survives broken or missing storage', () => {
    localStorage.clear();
    const store = new LocalStorageStore(localStorage);
    store.write('session', 1);
    expect(localStorage.getItem('al-tiro:session')).toBe('1');

    localStorage.setItem('al-tiro:bad', '{not json');
    expect(store.read('bad')).toBeNull();

    const disabled = new LocalStorageStore(null);
    disabled.write('x', 1);
    expect(disabled.read('x')).toBeNull();

    const full = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('nope');
      },
    } as unknown as Storage;
    expect(() => new LocalStorageStore(full).write('x', 1)).not.toThrow();
    expect(() => new LocalStorageStore(full).remove('x')).not.toThrow();
  });
});
