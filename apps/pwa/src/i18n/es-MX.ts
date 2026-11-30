/**
 * Every string the shopper or staff sees, in Spanish (es-MX), grouped by feature.
 * Rules and glossary: docs/UX_WRITING.md. Never hard-code copy in components.
 */
export const esMX = {
  app: {
    name: 'Al Tiro',
    tagline: 'Escanea, paga y sal.',
  },

  /** Screen 1: entering the store from its QR (`/s/:storeCode`). */
  storeEntry: {
    title: 'Entrada',
    loading: 'Abriendo la tienda',
    heading: 'Compra sin hacer fila',
    lede: 'Tu teléfono es la caja: escaneas, pagas con CoDi y te vas.',
    howItWorks: 'Así funciona',
    howItWorksAgain: '¿Cómo funciona?',
    steps: [
      {
        title: 'Escanea cada producto',
        body: 'Apunta la cámara al código de barras. Frutas y verduras se pesan en el área de empaque.',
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
  },

  /** App shell: routing fallbacks, connectivity, updates. */
  shell: {
    /** Read by screen readers when a screen is still loading its code. */
    loading: 'Cargando',
    home: {
      title: 'Escanea el QR de la entrada',
      body: 'Está en la entrada de la tienda. Ábrelo con la cámara de tu teléfono para empezar a comprar.',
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
    },
    update: {
      ready: 'Hay una versión nueva. Se usará la próxima vez que abras Al Tiro.',
    },
  },
} as const;

export type Strings = typeof esMX;
