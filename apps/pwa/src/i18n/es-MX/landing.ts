/**
 * Public presentation screen (`/`, #362). Every string is es-MX and addresses the reader as
 * "tú" (docs/UX_WRITING.md). No unverifiable claim: no "instantáneo", no "en segundos", no
 * "cero comisión", no savings figures, no partner or bank names and no "la primera app".
 */
export const landing = {
  /** Document title; the shell appends "· Al Tiro". The static `index.html` carries the full one. */
  title: 'Paga con CoDi sin hacer fila',
  hero: {
    title: 'Al Tiro',
    line: 'Tu teléfono es la caja. Escanea, paga con CoDi y sal sin hacer fila.',
    support: 'Para cualquier comercio que acepta CoDi. El pago llega directo a la cuenta de la tienda.',
    cta: 'Inicio',
    qrHint: '¿Ya tienes el QR de una tienda? Escanéalo con la cámara de tu teléfono.',
    imageAlt:
      'Comprobante de compra de Al Tiro con el monto pagado y el código QR que se muestra en la salida.',
  },
  videos: {
    title: 'Míralo en acción',
    lede: 'El recorrido completo: del QR de la entrada al comprobante en la salida.',
    /** Accessible name of the play facade, e.g. "Reproducir: Así funciona Al Tiro". */
    play: (title: string) => `Reproducir: ${title}`,
    captions: 'Español',
  },
  how: {
    title: 'Cómo funciona',
    steps: [
      {
        title: 'Escanea el QR de la entrada',
        body: 'Está en la puerta de la tienda. Ábrelo con la cámara de tu teléfono y empieza tu compra.',
      },
      {
        title: 'Escanea tus productos y paga con CoDi',
        body: 'Agrega cada producto y paga desde el banco de tu teléfono. El dinero llega a la cuenta de la tienda.',
      },
      {
        title: 'Muestra tu comprobante y sal',
        body: 'El personal revisa tu comprobante en la salida con un escaneo. Listo.',
      },
    ],
  },
  audience: {
    title: 'Para quién es',
    buyers: {
      title: 'Compradores',
      body: 'Sin fila: escaneas tu carrito y pagas desde el banco de tu teléfono.',
    },
    merchants: {
      title: 'Comercios',
      body: 'Crea tu cuenta de vendedor, registra tu tienda y conecta tu cuenta de pey: el dinero llega a tu propia cuenta. Tú decides quién revisa la salida.',
    },
  },
  demo: {
    title: 'Prueba la demo',
    lede: 'Cuatro cuentas para recorrer la plataforma completa, con la misma contraseña.',
    passwordLabel: 'Contraseña',
    roles: {
      buyer: 'Comprador',
      seller: 'Vendedor',
      reviewer: 'Revisor',
      admin: 'Administrador',
    },
    shows: {
      buyer: 'Tiendas y compras',
      seller: 'Alta, productos y panel',
      reviewer: 'Verificar salida',
      admin: 'Vista de la plataforma',
    },
    note: 'La tienda Súper Al Tiro Demo usa un banco simulado: no se mueve dinero.',
  },
  final: {
    title: '¿Listo? Entra a Al Tiro.',
    cta: 'Inicio',
  },
  footer: {
    madeFor: 'Hecho para Hackatón México 2026',
    repo: 'Código en GitHub',
    privacy: 'Aviso de privacidad',
  },
} as const;
