/**
 * Public presentation screen (`/`, #362). Every string is es-MX and addresses the reader as
 * "tú" (docs/UX_WRITING.md). No unverifiable claim: no "instantáneo", no "en segundos", no
 * "cero comisión", no savings figures, no partner or endorsement wording and no "la primera app".
 * The "El mercado" section's copy lives in `market.ts`; it names institutions only as sources.
 */
export const landing = {
  /** Document title; the shell appends "· Al Tiro". The static `index.html` carries the full one. */
  title: 'Paga con CoDi sin hacer fila',
  hero: {
    title: 'Escanea, paga con CoDi y sal sin hacer fila',
    line: 'Tu teléfono es la caja. Pagas desde tu banco y el dinero llega directo a la cuenta de la tienda.',
    /** The hero's primary action (#399): opens the login with the four published accounts visible. */
    demoCta: 'Probar la demo',
    /** The secondary way in: the role home for a known account, the login otherwise. */
    cta: 'Inicio',
    qrHint: '¿Ya estás en una tienda? Escanea el QR de la entrada con tu cámara.',
  },
  videos: {
    title: 'Míralo en acción',
    lede: 'El recorrido completo, del QR de la entrada al comprobante en la salida.',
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
        title: 'Agrega tus productos',
        body: 'Escanea el código de barras de cada uno. Tu carrito y el total se van armando en tu teléfono.',
      },
      {
        title: 'Paga con CoDi y sal',
        body: 'Autorizas el cobro en la app de tu banco. En la salida muestras tu comprobante y te vas.',
      },
    ],
  },
  audience: {
    title: 'Para quién es',
    buyers: {
      title: 'Compradores',
      body: 'Para una compra rápida no tienes que formarte en la caja. Pagas desde tu banco y te llevas un comprobante.',
    },
    merchants: {
      title: 'Comercios',
      body: 'Cualquier tienda que acepta CoDi puede usarlo. Registras tu tienda, conectas tu cuenta de pey y el dinero llega a tu cuenta. Tú eliges quién revisa la salida.',
    },
  },
  demo: {
    /** Title, password label and role names are shared in `demoAccounts` (#383). */
    lede: 'Cuatro cuentas, una por rol, con la misma contraseña.',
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
    mcp: 'Asistente MCP',
    privacy: 'Aviso de privacidad',
  },
} as const;
