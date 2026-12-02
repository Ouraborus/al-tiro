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
  merchantAuth: '/alta/acceso',
  merchantOnboarding: '/alta',
  /** `/alta` step 2: connect the store's payment account (pey). */
  merchantPayments: (storeId: string) => `/alta/pagos/${encodeURIComponent(storeId)}`,
  /** Merchant dashboard: the store's sales, peak hours and exit-check numbers. */
  merchantMetrics: '/panel',
} as const;
