import { describe, expect, it } from 'vitest';
import { SecureIds } from './secure-ids.js';
import { SystemClock } from './system-clock.js';

describe('system adapters', () => {
  it('SecureIds produces unique, url-safe, 128-bit ids', () => {
    const ids = new SecureIds();
    const values = new Set(Array.from({ length: 1_000 }, () => ids.next()));
    expect(values.size).toBe(1_000);
    for (const value of values) expect(value).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('SystemClock tells the current time', () => {
    const before = Date.now();
    const now = new SystemClock().now().getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now - before).toBeLessThan(1_000);
  });
});
