import type { Random } from '@al-tiro/domain';

/** Adapter: `Math.random`. Used for spot checks, not for anything security-sensitive. */
export class SystemRandom implements Random {
  next(): number {
    return Math.random();
  }
}
