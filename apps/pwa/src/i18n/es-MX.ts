/**
 * Every string the shopper or staff sees, in Spanish (es-MX), grouped by feature.
 * Rules and glossary: docs/UX_WRITING.md. Never hard-code copy in components.
 */
export const esMX = {
  app: {
    name: 'Al Tiro',
    tagline: 'Escanea, paga y sal.',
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
