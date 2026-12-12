/**
 * shopper copy namespaces (#194). Re-exported by `../es-MX.ts`, the single import surface.
 */
import { pricing } from './pricing';

/**
 * Landing page (`/`): scan the store's QR, or walk into a store from the buyer's directory
 * (#341).
 */
export const home = {
  title: 'Escanea el QR de la entrada',
  body: 'Está en la entrada de la tienda. Ábrelo con la cámara de tu teléfono para empezar a comprar.',
  storesTitle: 'Tiendas',
  storesLede: 'Si no tienes el QR a la mano, entra a una tienda de la lista.',
  /** The list could not be read; the screen keeps working, this is the way back. */
  storesError: 'No pudimos cargar las tiendas. Escanea el QR de la entrada o inténtalo de nuevo.',
  storesRetry: 'Intentar de nuevo',
  /** The directory is empty: no store has been registered or seeded here yet. */
  storesEmpty: 'Todavía no hay tiendas.',
  /** Badge on a store that only simulates the payment. */
  demonstration: 'Demostración',
  live: 'Pagos reales con CoDi',
  privacyLink: 'Aviso de privacidad',
} as const;

/** Screen 1: entering the store from its QR (`/s/:storeCode`). */
export const storeEntry = {
  title: 'Entrada',
  loading: 'Abriendo la tienda',
  heading: 'Compra sin hacer fila',
  lede: 'Tu teléfono es la caja: escaneas, pagas con CoDi y te vas.',
  howItWorks: 'Así funciona',
  howItWorksAgain: '¿Cómo funciona?',
  steps: [
    {
      title: 'Escanea cada producto',
      body: 'Apunta la cámara al código de barras. Las frutas y verduras a granel se pesan en el área de empaque.',
    },
    {
      title: 'Paga con CoDi',
      body: 'Autorizas el cobro en la app de tu banco. Sin tarjeta ni efectivo.',
    },
    {
      title: 'Muestra tu comprobante',
      body: 'A la salida, el personal de apoyo escanea tu comprobante de compra y listo.',
    },
  ],
  /** Shown right above the start button, before the browser asks for the camera. */
  cameraNote: 'Te pediremos permiso para usar la cámara. Solo la usamos para leer códigos de barras.',
  start: 'Empezar a escanear',
  starting: 'Abriendo la cámara',
  resume: {
    heading: 'Tu compra sigue abierta',
    lede: 'Sigue escaneando y paga cuando termines.',
    cartTitle: 'Tu carrito',
    items: (items: number) => (items === 0 ? 'Vacío' : items === 1 ? '1 producto' : `${items} productos`),
    continue: 'Seguir comprando',
    startOver: 'Empezar una compra nueva',
    /** The QR was scanned again after paying: keep the receipt or start another purchase. */
    paid: {
      heading: 'Esta compra ya está pagada',
      lede: 'Tu comprobante sigue disponible. Para comprar algo más, empieza una compra nueva.',
      receipt: 'Ver comprobante',
      startOver: 'Empezar otra compra',
    },
  },
  errors: {
    notFound: {
      title: 'No encontramos esta tienda',
      body: 'Este QR no corresponde a una tienda de Al Tiro. Pide ayuda al personal de apoyo.',
      action: 'Ir al inicio',
    },
    offline: {
      title: 'Necesitas conexión para entrar',
      body: 'Conéctate al wifi de la tienda o busca mejor señal. Entramos en cuanto vuelva la conexión.',
      action: 'Intentar de nuevo',
    },
    unavailable: {
      title: 'No pudimos abrir la tienda',
      body: 'Algo falló de nuestro lado. Inténtalo de nuevo en un momento.',
      action: 'Intentar de nuevo',
    },
  },
} as const;

/** Screen 2: scanning products with the camera (`/escanear`). */
export const scanner = {
  title: 'Escanear',
  heading: 'Escanea tus productos',
  /** Announced when the store QR drops the buyer into scan mode, so the jump is not disorienting. */
  arrived: (store: string) => `Estás en ${store}`,
  hint: 'Apunta al código de barras',
  starting: 'Encendiendo la cámara',
  torch: 'Linterna',
  produce: '¿Llevas fruta o verdura?',
  added: {
    undo: 'Deshacer',
    /** Read by screen readers after each scan. */
    announce: (name: string, price: string) => `${name}, ${price}. Agregado a tu carrito.`,
    undone: (name: string) => `Quitamos ${name} de tu carrito`,
  },
  queued: {
    title: 'Guardado sin conexión',
    body: (pending: number) =>
      pending === 1
        ? 'Lo agregamos en cuanto vuelva la señal.'
        : `${pending} productos se agregan en cuanto vuelva la señal.`,
  },
  manual: {
    open: 'Escribir código',
    title: 'Escribe el código',
    label: 'Número del código de barras',
    help: 'Son los números debajo de las barras: de 8 a 13 dígitos.',
    submit: 'Agregar producto',
    tooShort: 'Escribe de 8 a 13 dígitos, sin espacios.',
    invalid: 'Ese número no es un código válido. Revísalo dígito por dígito.',
  },
  problems: {
    notFound: {
      title: 'No encontramos este producto',
      body: 'Pide ayuda al personal de apoyo: ellos lo agregan a tu carrito.',
      action: 'Seguir escaneando',
    },
    invalid: {
      title: 'No pudimos leer el código',
      body: 'Acerca un poco el producto o escribe el número a mano.',
      action: 'Escribir código',
    },
    expired: {
      title: 'Tu visita terminó',
      body: 'Escanea de nuevo el QR de la entrada para empezar otra compra.',
      action: 'Volver a la entrada',
    },
    /** The visit is paid, not gone: the receipt is the way out and a new purchase the way on. */
    paid: {
      title: 'Esta compra ya está pagada',
      body: 'Tu comprobante sigue aquí. Para comprar algo más, empieza una nueva compra.',
      action: 'Ver comprobante',
      startOver: 'Empezar otra compra',
    },
    locked: {
      title: 'Tienes un pago en curso',
      body: 'Termina el pago o espera a que venza para seguir escaneando.',
      action: 'Ir al pago',
    },
    unavailable: {
      title: 'No pudimos agregar el producto',
      body: 'Algo falló de nuestro lado. Escanéalo de nuevo en un momento.',
      action: 'Seguir escaneando',
    },
    undo: {
      title: 'No pudimos quitar el producto',
      body: 'Sigue en tu carrito. Quítalo desde ahí.',
      action: 'Ir al carrito',
    },
  },
  camera: {
    denied: {
      title: 'No tenemos acceso a la cámara',
      body: 'Actívala en los ajustes del navegador o escribe el código de cada producto.',
    },
    unsupported: {
      title: 'Tu teléfono no puede escanear aquí',
      body: 'Escribe el número que aparece debajo de las barras de cada producto.',
    },
    unavailable: {
      title: 'La cámara no respondió',
      body: 'Puede que otra app la esté usando. Ciérrala e inténtalo de nuevo.',
      retry: 'Intentar de nuevo',
    },
  },
  produceSheet: {
    title: '¿Llevas fruta o verdura?',
    body: 'Las frutas y verduras a granel se pesan en el área de empaque. El personal de apoyo les pone una etiqueta con el precio. Escanea esa etiqueta como cualquier producto.',
    action: 'Seguir escaneando',
  },
  noSession: {
    title: 'Primero entra a la tienda',
    body: 'Escanea el QR de la entrada para empezar a comprar.',
    action: 'Ir al inicio',
  },
  dock: {
    items: (count: number) =>
      count === 0 ? 'Carrito vacío' : count === 1 ? '1 producto' : `${count} productos`,
    cart: 'Ver carrito',
  },
} as const;

/** Screen 3: reviewing the cart before paying (`/carrito`). */
export const cart = {
  title: 'Carrito',
  heading: 'Tu carrito',
  items: (count: number) => (count === 1 ? '1 producto' : `${count} productos`),
  keepScanning: 'Seguir escaneando',
  unitPrice: (price: string) => `${price} c/u`,
  weighed: (weight: string, perKg: string) => `${weight} · ${perKg}/kg`,
  weighedBadge: 'Pesado en tienda',
  quantity: (name: string) => `Cantidad de ${name}`,
  decrease: 'Quitar uno',
  increase: 'Agregar uno',
  remove: (name: string) => `Quitar ${name}`,
  removed: (name: string) => `Quitamos ${name}`,
  undo: 'Deshacer',
  restored: (name: string) => `Regresamos ${name} a tu carrito`,
  /** Read by screen readers after a quantity change. */
  // The amount is what the shopper will pay, so the announcement never reads the subtotal (#330).
  quantityChanged: (name: string, quantity: number, total: string) =>
    `${name}: ${quantity}. ${pricing.totalToPay} ${total}.`,
  total: 'Total',
  /** Visible label of the dock action: the amount sits next to it, so it is not repeated. */
  payAction: 'Pagar',
  /** Accessible name of the dock action, with the amount the shopper is authorising. */
  pay: (total: string) => `Pagar ${total}`,
  payNeedsConnection: 'Para pagar necesitas conexión. Tu carrito está guardado en el teléfono.',
  payPending: (count: number) =>
    count === 1
      ? 'Antes de pagar, esperamos a que se agregue el producto que escaneaste sin señal.'
      : `Antes de pagar, esperamos a que se agreguen los ${count} productos que escaneaste sin señal.`,
  produceReminder: {
    title: '¿Llevas fruta o verdura?',
    body: 'Pésala en el área de empaque antes de pagar. El personal de apoyo le pone la etiqueta con el precio.',
  },
  savedCopy: 'Sin conexión. Este es tu carrito guardado en el teléfono.',
  /** The device snapshot is on screen while the API confirms prices and totals (#343). */
  updating: 'Actualizando…',
  locked: {
    title: 'Tienes un pago en curso',
    body: 'Para cambiar tu carrito, termina el pago o espera a que venza.',
    action: 'Ir al pago',
  },
  /** The checkout was paid: the cart is history, but its receipt and a new purchase are not. */
  paid: {
    title: 'Esta compra ya está pagada',
    body: 'Tu comprobante sigue aquí. Para comprar algo más, empieza una nueva compra.',
    action: 'Ver comprobante',
    startOver: 'Empezar otra compra',
  },
  empty: {
    title: 'Tu carrito está vacío',
    body: 'Escanea el código de barras de tu primer producto para empezar.',
    action: 'Escanear productos',
  },
  /** A change that could not be saved. The shared error state adds the support reference. */
  errors: {
    expired: {
      title: 'Tu visita terminó',
      body: 'Escanea de nuevo el QR de la entrada para empezar otra compra.',
      action: 'Volver a la entrada',
    },
    offline: {
      title: 'No guardamos el cambio',
      body: 'Estás sin conexión. Tu carrito sigue en el teléfono. Lo intentamos de nuevo en cuanto vuelva la señal.',
      action: 'Intentar de nuevo',
    },
    unavailable: {
      title: 'No pudimos guardar el cambio',
      body: 'Algo falló de nuestro lado. Inténtalo de nuevo; si sigue, muestra el código de referencia al personal de apoyo.',
      action: 'Intentar de nuevo',
    },
  },
  noSession: {
    title: 'Primero entra a la tienda',
    body: 'Escanea el QR de la entrada para empezar a comprar.',
    action: 'Ir al inicio',
  },
} as const;

/** Screen 4: paying with CoDi (`/pagar`). */
export const checkout = {
  title: 'Pagar',
  heading: 'Paga con CoDi',
  lede: 'Te llega un cobro a la app de tu banco. Lo aceptas ahí y el dinero va directo a la tienda.',
  totalLabel: 'Total a pagar',
  items: (count: number) => (count === 1 ? '1 producto' : `${count} productos`),
  phone: {
    label: 'Tu número celular',
    help: 'El que tienes registrado en CoDi en la app de tu banco. 10 dígitos.',
    invalid: 'Escribe los 10 dígitos de tu celular, sin espacios.',
    remember: 'Recordar en este teléfono',
  },
  pay: (total: string) => `Pagar ${total} con CoDi`,
  sending: 'Solicitando el cobro',
  backToCart: 'Volver al carrito',
  needsConnection: 'Para pagar necesitas conexión. Tu carrito está guardado.',
  waiting: {
    badge: 'Esperando tu pago',
    heading: 'Acepta el cobro en tu banco',
    steps: (store: string, total: string) => [
      { title: 'Abre la app de tu banco', body: 'La que usas para CoDi en este celular.' },
      { title: 'Busca el cobro CoDi', body: `Es de ${store} por ${total}.` },
      { title: 'Acéptalo', body: 'Aquí lo confirmamos al instante, sin que hagas nada más.' },
    ],
    expiresIn: (time: string) => `El cobro vence en ${time}`,
    openBank: 'Abrir app del banco',
    offline: 'Sin conexión. Si ya aceptaste el cobro, lo confirmamos en cuanto vuelva la señal.',
    help: {
      open: '¿No te llegó el cobro?',
      title: '¿No te llegó el cobro?',
      items: [
        'Revisa que el número sea el que tienes registrado en CoDi en tu banco.',
        'Abre la app del banco. A veces el aviso no aparece, pero el cobro sí está ahí.',
        'Si no llega, deja que venza y solicítalo de nuevo. No se te cobra nada.',
      ],
      close: 'Cerrar la ayuda',
    },
  },
  paid: {
    heading: '¡Listo, pagado!',
    body: 'Tu banco confirmó el pago. Ahora te mostramos tu comprobante de compra.',
    action: 'Ver comprobante',
  },
  expired: {
    heading: 'El cobro venció',
    body: 'No se te cobró nada. Puedes solicitarlo de nuevo cuando quieras.',
    retry: 'Solicitar el cobro de nuevo',
  },
  failed: {
    heading: 'El pago no se completó',
    body: 'Tu banco no aceptó el cobro. No se te cobró nada. Revisa tu app del banco o inténtalo de nuevo.',
    retry: 'Intentar de nuevo',
  },
  /**
   * A charge that could not be sent. Each one is a section-level error state below the ticket:
   * what happened, what to do now, and the reference code to show staff (ADR-0015). The field
   * error in `phone.invalid` is only for the number itself.
   */
  errors: {
    offline: {
      title: 'El cobro no salió',
      body: 'Estás sin conexión. Tu carrito está guardado en el teléfono. Lo intentamos de nuevo en cuanto vuelva la señal.',
      action: 'Intentar de nuevo',
    },
    provider: {
      title: 'El servicio de cobros no responde',
      body: 'No se te cobró nada. Inténtalo de nuevo en un momento.',
      action: 'Intentar de nuevo',
    },
    storeNotConnected: {
      title: 'Esta tienda no puede cobrar todavía',
      body: 'La tienda no ha conectado sus cobros con CoDi. Pide ayuda al personal de apoyo y muéstrales el código de referencia.',
      action: 'Volver al carrito',
    },
    rejected: {
      title: 'Revisa tu número',
      body: 'No pudimos enviar el cobro. No se te cobró nada. Corrige tu número celular si hace falta.',
      action: 'Intentar de nuevo',
    },
    unavailable: {
      title: 'No pudimos enviar el cobro',
      body: 'Algo falló de nuestro lado y no se te cobró nada. Inténtalo de nuevo en un momento.',
      action: 'Intentar de nuevo',
    },
  },
  empty: {
    title: 'No hay nada que pagar',
    body: 'Tu carrito está vacío. Escanea tus productos primero.',
    action: 'Escanear productos',
  },
  expiredVisit: {
    title: 'Tu visita terminó',
    body: 'Escanea de nuevo el QR de la entrada para empezar otra compra.',
    action: 'Volver a la entrada',
  },
  /**
   * The two checkout modes of a live store and the marks of a simulated purchase (#397). The
   * choice only appears where payments are live; a simulated store keeps its automatic flow.
   */
  simulated: {
    legend: '¿Cómo quieres pagar?',
    codi: 'Pagar con CoDi',
    codiHelp: 'Te llega un cobro a tu banco y el dinero va directo a la tienda.',
    option: 'Simular el pago',
    optionHelp: 'No se mueve dinero. Tu comprobante dirá que el pago fue simulado.',
    /** The short mark while waiting, in the paid moment and at the exit. */
    waitingMark: 'Pago simulado · no se cobra nada',
    /** The pay button of the selected mode: it must say which mode will run. */
    pay: (total: string) => `Simular el pago de ${total}`,
    noCharge: 'Elegiste un pago simulado. No se te cobra nada y el comprobante dirá que fue simulado.',
    paidBody: 'El banco simulado confirmó el pago. No se te cobró nada. Ahora te mostramos tu comprobante.',
  },
  demo: {
    title: 'Banco simulado',
    body: 'Este cobro es simulado: aquí respondes tú por el banco y no se mueve dinero.',
    approve: 'Aprobar pago',
    reject: 'Rechazar',
    expire: 'Dejar vencer',
  },
} as const;

/** Screen 5: the digital receipt that staff scan at the exit (`/comprobante`). */
export const exitPass = {
  title: 'Comprobante de compra',
  celebrate: '¡Listo, al tiro!',
  heading: 'Tu comprobante de compra',
  lede: 'Muéstralo al personal de apoyo en la salida. Lo escanean y listo.',
  loading: 'Preparando tu comprobante',
  qrLabel: (total: string) => `Código QR de tu comprobante de compra por ${total}`,
  live: 'En vivo',
  rotation: 'El código cambia cada 15 segundos: una captura de pantalla no sirve.',
  brightness: 'Sube el brillo de tu pantalla para que lo lean más rápido.',
  facts: {
    // The summary's amount row already says "Pagado" (#331); this fact is the time it happened.
    paid: 'Pagado a las',
    reference: 'Referencia',
    validUntil: 'Válido hasta',
  },
  /**
   * A simulated purchase is still a valid receipt: the mark says only that no money moved (#397).
   */
  simulated: {
    badge: 'Pago simulado',
    body: 'No se cobró nada. Tu comprobante es válido para salir de la tienda.',
  },
  items: (count: number) => (count === 1 ? '1 producto' : `${count} productos`),
  showItems: (count: number) => `Ver lo que compraste (${count})`,
  unitLine: (quantity: number, price: string) => `${quantity} × ${price}`,
  offline: 'Sin conexión. El código se actualiza en cuanto vuelva la señal.',
  finish: 'Ir al inicio',
  notReady: {
    title: 'Tu comprobante aparece al pagar',
    body: 'En cuanto tu banco confirme el pago, aquí verás tu comprobante de compra.',
    action: 'Ir al pago',
  },
  expired: {
    title: 'Tu comprobante venció',
    body: 'Tu compra sigue pagada. Pide ayuda al personal de apoyo para salir.',
  },
  /** A receipt that could not be read. The shared error state adds the support reference. */
  errors: {
    offline: {
      title: 'No pudimos abrir tu comprobante',
      body: 'Estás sin conexión. Tu compra sigue pagada. En cuanto vuelva la señal, mostramos tu comprobante.',
      action: 'Intentar de nuevo',
    },
    unavailable: {
      title: 'No pudimos mostrar tu comprobante',
      body: 'Tu compra sigue pagada. Inténtalo de nuevo; si sigue, pide ayuda al personal de apoyo con el código de referencia.',
      action: 'Intentar de nuevo',
    },
  },
  noSession: {
    title: 'Primero entra a la tienda',
    body: 'Escanea el QR de la entrada para empezar a comprar.',
    action: 'Ir al inicio',
  },
} as const;

/**
 * Buyer surface: the paid purchases kept by the server (`/compras`, `/compras/:checkoutId`). The
 * cart lives on the device; the history is the account's, so it survives the visit (#343).
 */
export const purchases = {
  title: 'Mis compras',
  heading: 'Mis compras',
  loading: 'Cargando tus compras',
  /** The next page of the history; the cursor is the API's, never a page number on the device. */
  more: 'Ver más',
  loadingMore: 'Cargando más compras',
  /** Store, when it was paid and how many items, on one line that never truncates. */
  whenItems: (when: string, items: number) =>
    `${when} · ${items === 1 ? '1 producto' : `${items} productos`}`,
  total: 'Total',
  statusLabel: 'Estado del comprobante',
  status: {
    valid: 'Vigente',
    used: 'Usado',
    expired: 'Vencido',
  },
  empty: {
    title: 'Aún no tienes compras.',
    body: 'Cuando pagues una compra, aquí verás su detalle y su comprobante.',
    action: 'Ir a las tiendas',
  },
  /** A history that could not be read. The shared error state adds the support reference. */
  errors: {
    offline: {
      title: 'No pudimos cargar tus compras',
      body: 'Estás sin conexión. Vuelve a intentarlo cuando recuperes la señal.',
      action: 'Intentar de nuevo',
    },
    unavailable: {
      title: 'No pudimos cargar tus compras',
      body: 'Algo falló de nuestro lado. Inténtalo de nuevo en un momento.',
      action: 'Intentar de nuevo',
    },
  },
  detail: {
    title: 'Tu compra',
    heading: 'Tu compra',
    back: 'Volver a mis compras',
    loading: 'Cargando tu compra',
    paidAt: (when: string) => `Pagada el ${when}`,
    receipt: 'Ver comprobante',
    itemsHeading: 'Lo que compraste',
    /** A unit line: the quantity was paid; the price is the server's. */
    unitLine: (quantity: number, price: string) => `${quantity} × ${price}`,
    weighed: (weight: string) => weight,
    errors: {
      offline: {
        title: 'No pudimos cargar tu compra',
        body: 'Estás sin conexión. Vuelve a intentarlo cuando recuperes la señal.',
        action: 'Intentar de nuevo',
      },
      unavailable: {
        title: 'No pudimos cargar tu compra',
        body: 'Algo falló de nuestro lado. Inténtalo de nuevo en un momento.',
        action: 'Intentar de nuevo',
      },
      notFound: {
        title: 'No encontramos esta compra',
        body: 'Puede que ya no esté disponible. Vuelve a tu historial de compras.',
        action: 'Ir a mis compras',
      },
    },
  },
  /** Polite announcements: a page arrived, or a newer page was appended. */
  announcer: {
    loaded: (count: number) => (count === 1 ? '1 compra cargada' : `${count} compras cargadas`),
    more: (count: number) => (count === 1 ? '1 compra más' : `${count} compras más`),
  },
} as const;
