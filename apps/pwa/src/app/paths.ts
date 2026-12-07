/**
 * Addresses of the screens. Screens link to each other through these, never by importing each
 * other (AGENTS.md §4.3). Each feature's `path` must match its entry here.
 */
export const PATHS = {
  home: '/',
  /** Public privacy notice (#118); also the Google consent screen's privacy policy URL. */
  privacy: '/privacidad',
  /** Public impact case and savings calculator (#24). */
  impactCalculator: '/impacto',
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
  /**
   * The dashboard focused on one store. `/panel` resolves the store from the API list, so this
   * only preselects: an id that is not the caller's is ignored, never fetched.
   */
  merchantMetricsFor: (storeId: string) => `/panel?tienda=${encodeURIComponent(storeId)}`,
} as const;
