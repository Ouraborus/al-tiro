/**
 * staff copy namespaces (#194). Re-exported by `../es-MX.ts`, the single import surface.
 */

/**
 * Staff screens (`/staff`): sign in at the counter and verify a shopper's digital receipt at the
 * exit. Written for someone standing in a store, one hand on the phone, shopper waiting.
 */
export const staff = {
  title: 'Personal',
  /** Shown for the instant a reviewer's store is resolved from the account session. */
  loading: 'Abriendo tu tienda',
  home: {
    title: 'Personal',
    /** The header of a staff account that verifies at one store (#339). */
    oneStore: (store: string) => `Verificas en ${store}`,
    /** The header when the account serves several stores; the selector below picks one (#339). */
    severalStores: (count: number) => `Verificas en ${count} tiendas`,
    lede: 'Desde aquí verificas el comprobante de cada cliente en la salida.',
    /** Nothing to verify yet: the account has no store assigned (#339). */
    noStores: {
      title: 'Aún no tienes tiendas asignadas',
      body: 'Pídele a la persona dueña de la tienda que te asigne una.',
    },
    /** The store selector above the lists, shown when the account serves several stores (#339). */
    store: {
      label: 'Tienda',
      changed: (store: string) => `Ahora ves ${store}`,
    },
    /** `/staff` could not read the reviewer's store (network, 5xx): retry in place (#304). */
    loadingError: {
      title: 'No pudimos abrir tu tienda',
      body: 'Revisa tu conexión e inténtalo de nuevo.',
      retry: 'Intentar de nuevo',
    },
    verify: 'Verificar comprobante',
    verifyHint: 'Escanea el comprobante del cliente',
    signOut: 'Cerrar sesión',
    checks: {
      title: 'Tus revisiones',
      body: 'Últimos 7 días',
      none: 'Aún no has hecho ninguna revisión.',
      line: (checks: number, mismatches: number) =>
        checks === 1
          ? `1 revisión · ${mismatches === 1 ? '1 diferencia' : 'sin diferencias'}`
          : `${checks} revisiones · ${mismatches === 1 ? '1 diferencia' : `${mismatches} diferencias`}`,
    },
    /**
     * Evidence for each difference (#85): amount, time and the receipt behind it. The empty
     * state is neutral on purpose: a store with no differences is a good week, not a failure,
     * and nobody is blamed.
     */
    differences: {
      title: 'Diferencias recientes',
      body: 'Las revisiones que no coincidieron con el comprobante.',
      loading: 'Cargando diferencias recientes',
      emptyTitle: 'Aún no hay diferencias registradas',
      emptyBody: 'Cuando una revisión no coincida con el comprobante, aparecerá aquí con su monto y su hora.',
      unavailable: 'No pudimos cargar las diferencias.',
      retry: 'Intentar de nuevo',
      openReceipt: 'Ver comprobante',
      announce: (count: number) =>
        count === 0
          ? 'No hay diferencias recientes'
          : count === 1
            ? '1 diferencia reciente'
            : `${count} diferencias recientes`,
      receipt: {
        title: 'Comprobante',
        close: 'Cerrar',
        loading: 'Cargando el comprobante',
        unavailable: 'No pudimos abrir el comprobante. Inténtalo de nuevo.',
        retry: 'Intentar de nuevo',
        total: 'Total',
        items: (count: number) => (count === 1 ? '1 producto' : `${count} productos`),
      },
    },
  },
  /** The basket lines of a receipt, shared by the verify screen and the staff panel (#85). */
  receiptLines: {
    unitLine: (quantity: number, price: string) => `${quantity} × ${price}`,
    weighed: (grams: number) => `${grams} g`,
  },
  verify: {
    title: 'Verificar comprobante',
    heading: 'Escanea el comprobante',
    lede: 'Apunta la cámara al QR del comprobante del cliente.',
    back: 'Volver',
    starting: 'Abriendo la cámara',
    scanning: 'Buscando el QR',
    verifying: 'Revisando el comprobante',
    scanAgain: 'Escanear otro comprobante',
    cameraErrors: {
      denied: {
        title: 'Sin permiso para la cámara',
        body: 'Activa la cámara para Al Tiro en los ajustes del teléfono e inténtalo de nuevo.',
        action: 'Intentar de nuevo',
      },
      unsupported: {
        title: 'Este teléfono no puede escanear QR',
        body: 'Abre Al Tiro en un teléfono con cámara y vuelve a intentarlo.',
      },
      unavailable: {
        title: 'No pudimos abrir la cámara',
        body: 'Puede que otra app la esté usando. Ciérrala e inténtalo de nuevo.',
        action: 'Intentar de nuevo',
      },
    },
    /**
     * A verification the server could not answer. Each one says what happened and what the
     * staff member can do; the shared error state adds the reference to show their encargado.
     */
    errors: {
      offline: {
        title: 'No pudimos revisar el comprobante',
        body: 'Revisa tu conexión e inténtalo de nuevo.',
        action: 'Intentar de nuevo',
      },
      unavailable: {
        title: 'El sistema no respondió',
        body: 'No pudimos revisar el comprobante. Inténtalo de nuevo; si sigue, avisa a tu encargado con el código de referencia.',
        action: 'Intentar de nuevo',
      },
      invalidCode: {
        title: 'No pudimos leer este código',
        body: 'Apunta la cámara al QR del comprobante. Si es una captura de pantalla, pide el código en pantalla.',
        action: 'Escanear otro comprobante',
      },
      rateLimited: {
        title: 'Espera un momento',
        body: 'Hubo varios intentos seguidos. Espera un momento y vuelve a escanear.',
        action: 'Escanear otro comprobante',
      },
    },
    sessionLost: {
      title: 'Tu sesión terminó',
      body: 'Entra de nuevo con tu cuenta para seguir verificando en la salida.',
      action: 'Entrar',
    },
    verdicts: {
      valid: {
        title: 'Comprobante válido',
        body: 'Puede pasar. Que tenga buen día.',
      },
      'already-verified': {
        title: 'Este comprobante ya se escaneó',
        body: 'Alguien más ya lo escaneó. Revisa la compra antes de dejarlo pasar.',
        /** The same warning with the receipt to compare: staff record the outcome instead. */
        reusedBody: (time: string) =>
          `Se usó por primera vez a las ${time}. Compara los productos con la compra antes de dejarlo pasar.`,
      },
      expired: {
        title: 'Este comprobante venció',
        body: 'La compra está pagada, pero el comprobante ya no es válido. Pide apoyo al encargado.',
      },
      'other-store': {
        title: 'Este comprobante es de otra tienda',
        body: 'Este comprobante es de una tienda que no tienes asignada. Pide apoyo al encargado.',
      },
      'not-paid': {
        title: 'Esta compra no está pagada',
        body: 'No dejes pasar al cliente. Pide apoyo al encargado.',
      },
      forged: {
        title: 'Este comprobante no es nuestro',
        body: 'No podemos verificarlo. Pide apoyo al encargado.',
      },
      'stale-qr': {
        title: 'Este código ya cambió',
        body: 'Es una captura de pantalla o un código viejo. Pide el código en pantalla.',
      },
      'not-found': {
        title: 'No encontramos esta compra',
        body: 'El comprobante parece de Al Tiro, pero no está en el sistema. Pide apoyo al encargado.',
      },
    },
    check: {
      title: 'Revisión rápida',
      reasons: {
        'new-shopper': 'Es su primera compra en la tienda.',
        'high-risk-item': 'Lleva un producto que revisamos siempre.',
        'high-value': 'Es una compra de monto alto.',
        'large-basket': 'Es una compra con muchos productos.',
        'spot-check': 'Es una revisión al azar.',
      },
      body: 'Cuenta los productos de la compra y compáralos con esta lista.',
      items: (count: number) => (count === 1 ? '1 producto' : `${count} productos`),
      paid: (total: string) => `Pagado: ${total}`,
      allGood: 'Todo coincide',
      mismatch: 'No coincide',
      mismatchHelp: 'Pide apoyo al encargado con el comprobante a la vista.',
    },
    pass: {
      title: 'Puede pasar',
      body: 'Comprobante válido y revisión completa.',
      action: 'Escanear otro comprobante',
    },
    facts: {
      total: 'Total',
      paidAt: 'Pagado',
      /** The store the receipt belongs to, so the door sees whose pass it is (#339). */
      store: 'Tienda',
      /** A simulated purchase is valid; the mark says no money moved (#397). */
      simulated: 'Pago simulado',
      simulatedHelp: 'No se cobró nada.',
    },
  },
} as const;
