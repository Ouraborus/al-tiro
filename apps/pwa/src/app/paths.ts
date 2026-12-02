/**
 * Addresses of the screens. Screens link to each other through these, never by importing each
 * other (AGENTS.md §4.3). Each feature's `path` must match its entry here.
 */
export const PATHS = {
  home: '/',
  storeEntry: (storeCode: string) => `/s/${encodeURIComponent(storeCode)}`,
  scanner: '/escanear',
  cart: '/carrito',
  checkout: '/pagar',
  receipt: '/comprobante',
  staff: '/staff',
  staffVerify: '/staff/verificar',
  merchantOnboarding: '/alta',
} as const;
