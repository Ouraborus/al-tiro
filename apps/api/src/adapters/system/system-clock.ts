import type { Clock } from '../../application/ports/clock.js';

/** Real clock adapter backed by the system time. */
export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}
