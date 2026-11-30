import { describe, expect, it } from 'vitest';
import { FixedClock, ScriptedRandom, SequentialIds } from './deterministic.js';

describe('deterministic doubles', () => {
  it('FixedClock stays put until advanced, and returns copies', () => {
    const clock = new FixedClock('2026-12-01T00:00:00.000Z');
    const first = clock.now();
    first.setFullYear(2000);
    expect(clock.now().toISOString()).toBe('2026-12-01T00:00:00.000Z');
    clock.advance(1_500);
    expect(clock.now().toISOString()).toBe('2026-12-01T00:00:01.500Z');
  });

  it('SequentialIds counts up with a prefix', () => {
    const ids = new SequentialIds('co');
    expect([ids.next(), ids.next()]).toEqual(['co-1', 'co-2']);
  });

  it('ScriptedRandom cycles through valid values and rejects invalid scripts', () => {
    const random = new ScriptedRandom([0.1, 0.9]);
    expect([random.next(), random.next(), random.next()]).toEqual([0.1, 0.9, 0.1]);
    expect(() => new ScriptedRandom([])).toThrow();
    expect(() => new ScriptedRandom([1])).toThrow();
  });
});
