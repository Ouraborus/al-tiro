/**
 * Expected failures are values, not exceptions (AGENTS.md §3).
 * Exceptions are reserved for programming errors (broken invariants).
 */
export type Result<T, E extends string = string> = Ok<T> | Err<E>;

export interface Ok<T> {
  readonly ok: true;
  readonly value: T;
}

export interface Err<E extends string> {
  readonly ok: false;
  readonly error: E;
}

export const ok = <T>(value: T): Ok<T> => ({ ok: true, value });

export const err = <E extends string>(error: E): Err<E> => ({ ok: false, error });
