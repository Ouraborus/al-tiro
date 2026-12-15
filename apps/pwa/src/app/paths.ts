/**
 * Addresses of the screens. Screens link to each other through these, never by importing each
 * other (AGENTS.md §4.3). Each feature's `path` must match its entry here.
 */
export const PATHS = {
  /** Public presentation screen (#362). */
  landing: '/',
  /** The signed-in buyer's home: the store directory and the way into a store (#362). */
  home: '/tiendas',
  /** Public privacy notice (#118); also the Google consent screen's privacy policy URL. */
  privacy: '/privacidad',
  /** Public MCP server page (#422): phase 1, local stdio, linked from the landing footer. */
  mcp: '/mcp',
  storeEntry: (storeCode: string) => `/s/${encodeURIComponent(storeCode)}`,
  scanner: '/escanear',
  cart: '/carrito',
  checkout: '/pagar',
  receipt: '/comprobante',
  /** The signed-in buyer's paid purchases (#343): the list and one purchase's detail. */
  purchases: '/compras',
  purchaseDetail: (checkoutId: string) => `/compras/${encodeURIComponent(checkoutId)}`,
  staff: '/staff',
  staffVerify: '/staff/verificar',
  /**
   * The one login for every role (ADR-0020). `/alta/acceso` was the seller-only screen; existing
   * links keep working through the router's legacy alias.
   */
  access: '/entrar',
  /** Legacy address of the seller login, kept as an alias of `/entrar`. */
  merchantAuth: '/entrar',
  /** Merchant onboarding: register a store and see its entry QR. */
  merchantOnboarding: '/alta',
  /**
   * The entry QR of one of the seller's own stores, read-only (ADR-0023): a seller may own several
   * stores, so the id is in the address and the API list decides whether it is theirs.
   */
  merchantEntry: (storeId: string) => `/alta/tienda/${encodeURIComponent(storeId)}/entrada`,
  /** `/alta` step 2: connect the store's payment account (pey). */
  merchantPayments: (storeId: string) => `/alta/pagos/${encodeURIComponent(storeId)}`,
  /** Merchant dashboard: the store's sales, peak hours and exit-check numbers. */
  merchantMetrics: '/panel',
  /**
   * The seller's catalog (#334): scan a product's barcode and label it with its real name and
   * price. The store comes from the dashboard, so a link names it.
   */
  merchantProducts: (storeId: string) => `/panel/productos?tienda=${encodeURIComponent(storeId)}`,
  /**
   * The catalog without a store preselected. The menu offers it to a seller who has not opened a
   * dashboard yet; the screen resolves the store from the API list (and the device preference).
   */
  merchantProductsHome: '/panel/productos',
  /** The seller's review staff: create reviewers and choose the stores they may verify in (#338). */
  merchantStaff: '/alta/equipo',
  /** Read-only platform overview, admin role only (ADR-0020). */
  admin: '/admin',
  /**
   * The dashboard focused on one store. `/panel` resolves the store from the API list, so this
   * only preselects: an id that is not the caller's is ignored, never fetched.
   */
  merchantMetricsFor: (storeId: string) => `/panel?tienda=${encodeURIComponent(storeId)}`,
} as const;
