import { randomInt } from 'node:crypto';
import type { Random } from '@al-tiro/domain';

/** Adapter: `crypto.randomInt`, so the exit check cannot be predicted from a seed or a clock. */
export class SecureRandom implements Random {
  next(): number {
    return randomInt(0, 2 ** 32) / 2 ** 32;
  }
}
