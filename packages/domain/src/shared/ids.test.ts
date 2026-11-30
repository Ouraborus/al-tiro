import { describe, expect, it } from 'vitest';
import { id, storeId } from './ids.js';

describe('ids', () => {
  it('accepts url-safe identifiers', () => {
    expect(storeId('store_demo-01')).toBe('store_demo-01');
  });

  it.each(['', 'has space', 'a/b', 'x'.repeat(65)])('rejects "%s"', (value) => {
    expect(() => id(value)).toThrow(/Invalid id/);
  });
});
