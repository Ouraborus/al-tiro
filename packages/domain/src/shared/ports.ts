/** Capabilities the domain needs from the outside world. Adapters live in the apps. */

/** Current time. Injected so behaviour is deterministic in tests. */
export interface Clock {
  now(): Date;
}

/** Unique identifier generation. */
export interface IdGenerator {
  next(): string;
}

/** Uniform random number in [0, 1). Injected so random checks are reproducible in tests. */
export interface Random {
  next(): number;
}
