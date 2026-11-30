/**
 * Every string the shopper or staff sees, in Spanish (es-MX).
 * Rules and glossary: docs/UX_WRITING.md. Never hard-code copy in components.
 */
export const esMX = {
  app: {
    name: 'Al Tiro',
    tagline: 'Escanea, paga y sal.',
  },
} as const;

export type Strings = typeof esMX;
