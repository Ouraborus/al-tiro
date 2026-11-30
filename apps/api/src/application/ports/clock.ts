/** Port: current time. Injected so use cases and tests stay deterministic. */
export interface Clock {
  now(): Date;
}
