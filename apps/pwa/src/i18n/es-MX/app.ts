/**
 * app copy namespaces (#194). Re-exported by `../es-MX.ts`, the single import surface.
 */

export const app = {
  name: 'Al Tiro',
  tagline: 'Escanea, paga y sal.',
} as const;

/**
 * The four public demo accounts (#362, #383), shared by the landing's "Prueba la demo" section
 * and the floating card on the one login. Role names, copy labels and announcements live here
 * once so both screens say the same thing. HACKATHON(#31): remove after Hackatón México 2026.
 */
export const demoAccounts = {
  title: 'Prueba la demo',
  lede: 'Toca un correo o la contraseña para copiarlo.',
  /** The folded card's control on the login (#399): names what it opens, not a vague "Cuentas". */
  chip: 'Cuentas de prueba',
  expand: 'Ver las cuentas de prueba',
  collapse: 'Ocultar las cuentas de prueba',
  passwordLabel: 'Contraseña',
  /** Accessible names: what is copied, including the visible value (WCAG 2.5.3). */
  copyPassword: (password: string) => `Copiar la contraseña: ${password}`,
  copyEmail: (role: string, email: string) => `Copiar el correo del ${role}: ${email}`,
  copiedEmail: 'Correo copiado',
  copiedPassword: 'Contraseña copiada',
  fallback: 'No se pudo copiar. Ya está seleccionado: cópialo a mano.',
  /** On the login (#393): a tap fills the form instead of copying. */
  pickLede: 'Toca una cuenta y llenamos el correo y la contraseña por ti.',
  pickEmail: (role: string, email: string) => `${role}: ${email}. Llenar el acceso con esta cuenta`,
  picked: (role: string) => `Listo, llenamos la cuenta del ${role}. Toca Entrar.`,
  roles: {
    buyer: 'Comprador',
    seller: 'Vendedor',
    reviewer: 'Revisor',
    admin: 'Administrador',
  },
} as const;

/**
 * Shared error UI (`src/app/errors/`). Screens keep the copy for their own failures; this is
 * what every error shares: the fallback wording when a screen has none, the support reference
 * and the last-resort screen for a bug. Rules: `docs/UX_WRITING.md`, ADR-0015.
 */
export const errorSystem = {
  /** A bug, not an expected failure: the screen that threw cannot continue. */
  lastResort: {
    title: 'Algo se rompió',
    body: 'La pantalla dejó de responder. Tu compra sigue guardada en el teléfono. Vuelve a intentarlo.',
    retry: 'Intentar de nuevo',
    home: 'Ir al inicio',
  },
  /** Labels for the shared recovery rules in `present-error.ts`. */
  recovery: {
    retry: 'Intentar de nuevo',
    home: 'Ir al inicio',
    signIn: 'Entrar a mi cuenta',
    continue: 'Volver',
  },
  /**
   * Wording per error kind, used when the screen has no copy for the failure. A kind is a
   * promise: whatever happened, the shopper gets what happened + what to do now.
   */
  fallback: {
    offline: {
      title: 'Sin conexión',
      body: 'Seguimos intentando. Tu carrito está guardado en el teléfono.',
    },
    unavailable: {
      title: 'No pudimos completarlo',
      body: 'Algo falló de nuestro lado. Inténtalo de nuevo en un momento.',
    },
    'rate-limited': {
      title: 'Espera un momento',
      body: 'Hubo varios intentos seguidos. Espera unos minutos y vuelve a intentar.',
    },
    'expired-visit': {
      title: 'Tu visita terminó',
      body: 'Escanea de nuevo el QR de la entrada para empezar otra compra.',
      action: 'Volver a la entrada',
    },
    /**
     * A paid visit is not a lost visit (#292): the receipt is the proof of the purchase and the
     * only thing the shopper needs to leave. `action` opens the receipt, `startOver` begins again.
     */
    'visit-paid': {
      title: 'Esta compra ya está pagada',
      body: 'Tu comprobante sigue aquí. Para comprar algo más, empieza una nueva compra.',
      action: 'Ver comprobante',
      startOver: 'Empezar otra compra',
    },
    'not-found': {
      title: 'No encontramos esto',
      body: 'Puede que ya no exista. Escanea el QR de la entrada para empezar de nuevo.',
      action: 'Ir al inicio',
    },
    conflict: {
      title: 'Tu compra cambió',
      body: 'Inténtalo de nuevo para ver el estado más reciente.',
    },
    'invalid-input': {
      title: 'Revisa los datos',
      body: 'Algo de lo que escribiste no es válido. Corrígelo e inténtalo de nuevo.',
    },
    auth: {
      title: 'Tu sesión terminó',
      body: 'Entra de nuevo para seguir donde estabas.',
      action: 'Entrar a mi cuenta',
    },
    permission: {
      title: 'Nos falta un permiso',
      body: 'Revisa los permisos de Al Tiro en los ajustes del teléfono e inténtalo de nuevo.',
    },
    bug: {
      title: 'Algo se rompió',
      body: 'Vuelve a intentarlo. Si sigue pasando, copia los detalles y muéstraselos a soporte.',
    },
  },
  /** The reference code and the copyable diagnosis that make a report matchable. */
  support: {
    referenceLabel: 'Código de referencia',
    /** The server's id for the request: the handle support searches its logs with (#171). */
    requestLabel: 'Solicitud',
    copy: 'Copiar detalles',
    copied: 'Detalles copiados',
    copyFailed: 'No pudimos copiar. Anota el código y compártelo.',
  },
  /** Shown under the message when the API asked the client to wait for a rate limit. */
  retryAfter: (seconds: number) =>
    seconds < 60
      ? `Puedes intentar de nuevo en ${seconds} segundos.`
      : `Puedes intentar de nuevo en ${Math.ceil(seconds / 60)} minutos.`,
  /** Lines of the copied diagnosis. Technical values stay as-is, labels are ours. */
  diagnostics: {
    header: 'Al Tiro · diagnóstico de error',
    reference: (code: string) => `Código: ${code}`,
    when: (instant: string) => `Cuándo: ${instant}`,
    screen: (path: string) => `Pantalla: ${path}`,
    error: (code: string, kind: string) => `Error: ${code} · tipo ${kind}`,
    request: (id: string) => `Solicitud: ${id}`,
    status: (status: number) => `HTTP: ${status}`,
    connectivity: (online: boolean) => `Conexión: ${online ? 'en línea' : 'sin conexión'}`,
    browser: (agent: string) => `Navegador: ${agent}`,
  },
} as const;

/** App shell: routing fallbacks, connectivity, updates. */
export const shell = {
  /** Read by screen readers when a screen is still loading its code. */
  loading: 'Cargando',
  /**
   * The demo-mode notice (#213, #398): part of the band of every screen of a store whose payments
   * are simulated. Collapsing it leaves a labelled strip for the rest of the session. The strip
   * names the mode, never just "Demo", so it stays easy to find and understand.
   */
  demoNotice: {
    /** The collapsed strip's visible label; it is the start of the button's accessible name. */
    strip: 'Modo demostración · pagos simulados',
    collapse: 'Ocultar el aviso',
    expand: 'Ver el aviso de demostración',
    /** Shopper screens of any simulated store, including `demo`. */
    shopper: {
      heading: 'Tienda de demostración',
      body: 'Al Tiro todavía no cobra pagos reales aquí. Los pagos son simulados y no se te cobra nada.',
    },
    /** Merchant screens of a store outside LIVE_PAYMENT_STORES. HACKATHON(#31): remove after Hackatón México 2026 */
    merchant: {
      heading: 'Estás en modo demostración',
      body: 'Es una demostración del Hackatón México 2026. Al Tiro todavía no procesa pagos reales para tu tienda.',
    },
  },
  /**
   * The app menu (#155), reachable from the top of every screen. The entries depend on the
   * signed-in role (ADR-0020); a visitor without a session only sees the public screens and the
   * way in.
   */
  menu: {
    open: 'Abrir el menú',
    title: 'Menú',
    close: 'Cerrar el menú',
    home: 'Inicio',
    homeHint: 'Ver las tiendas y empezar una compra',
    purchases: 'Mis compras',
    purchasesHint: 'Revisa tus compras y sus comprobantes',
    merchant: 'Mis tiendas',
    merchantHint: 'Revisa el QR de tu tienda y sus cobros',
    panel: 'Panel de ventas',
    panelHint: 'Ventas, horas pico y revisiones',
    products: 'Productos',
    productsHint: 'Carga precios escaneando el código de barras',
    team: 'Equipo',
    teamHint: 'Las personas que revisan tus comprobantes',
    staff: 'Revisiones de salida',
    staffHint: 'Verifica los comprobantes en la salida',
    /** The seller's own exit-verification entry: the same screen with the seller's wording (#339). */
    verifyExit: 'Verificar salida',
    verifyExitHint: 'Escanea el comprobante en la salida de tus tiendas',
    admin: 'Administración',
    adminHint: 'Todas las tiendas y sus números',
    /** The paid receipt kept on the device after a new purchase starts (#292). */
    receipt: 'Mi comprobante de compra',
    receiptHint: 'Ver el comprobante de tu última compra',
    enter: 'Entrar',
    enterHint: 'Entra a tu cuenta o crea una',
    signOut: 'Cerrar sesión',
    signOutHint: 'Salir de tu cuenta en este teléfono',
  },
  notFound: {
    title: 'No encontramos esta página',
    body: 'Puede que el enlace esté incompleto. Escanea de nuevo el QR de la entrada de la tienda.',
    action: 'Ir al inicio',
  },
  loadFailed: {
    title: 'No pudimos abrir esta pantalla',
    body: 'Revisa tu conexión e inténtalo de nuevo.',
    action: 'Intentar de nuevo',
  },
  connectivity: {
    offline: 'Sin conexión. Puedes seguir escaneando; para pagar necesitas internet.',
    online: 'Conexión recuperada',
  },
  scanQueue: {
    synced: (count: number) =>
      count === 1
        ? 'Agregamos el producto que escaneaste sin conexión'
        : `Agregamos ${count} productos que escaneaste sin conexión`,
    /** The visit ended while offline scans waited: they cannot reach a finished session (#195). */
    sessionEnded: (count: number) =>
      count === 1
        ? 'Tu visita terminó. El producto que escaneaste sin conexión no se agregó. Escanea de nuevo el QR de la entrada.'
        : `Tu visita terminó. Los ${count} productos que escaneaste sin conexión no se agregaron. Escanea de nuevo el QR de la entrada.`,
    /** A scan kept offline that the server refused when the connection returned (#157). */
    rejected: (count: number) =>
      count === 1
        ? 'Un producto que escaneaste sin conexión no se agregó. Escanéalo de nuevo.'
        : `${count} productos que escaneaste sin conexión no se agregaron. Escanéalos de nuevo.`,
  },
  update: {
    ready: 'Hay una versión nueva. Se usará la próxima vez que abras Al Tiro.',
  },
} as const;
