import type { Clock, IdGenerator, Random } from '@al-tiro/domain';

/** Clock frozen at a given instant; `advance` moves it forward explicitly. */
export class FixedClock implements Clock {
  private current: Date;

  constructor(start: Date | string = '2026-12-01T12:00:00.000Z') {
    this.current = new Date(start);
  }

  now(): Date {
    return new Date(this.current);
  }

  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

/** Produces `prefix-1`, `prefix-2`, ... */
export class SequentialIds implements IdGenerator {
  private counter = 0;

  constructor(private readonly prefix = 'id') {}

  next(): string {
    this.counter += 1;
    return `${this.prefix}-${this.counter}`;
  }
}

/** Returns the given values in order, cycling. Use to script random checks. */
export class ScriptedRandom implements Random {
  private index = 0;

  constructor(private readonly values: readonly number[]) {
    if (values.length === 0 || values.some((v) => v < 0 || v >= 1)) {
      throw new Error('ScriptedRandom needs values in [0, 1)');
    }
  }

  next(): number {
    const value = this.values[this.index % this.values.length] as number;
    this.index += 1;
    return value;
  }
}
