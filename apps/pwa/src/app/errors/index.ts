/**
 * The shared error system (ADR-0015). Normalises any failure into an `AppError`, decides how it
 * is presented (copy, tone, recovery, reference) and renders it through the one error primitive.
 * Screens keep their own wording in `es-MX.ts` and pass it as `copy`; the system fills the rest.
 */
export * from './app-error';
export * from './boundary';
export * from './diagnostics';
export * from './error-reference';
export * from './present-error';
export * from './render-error';
