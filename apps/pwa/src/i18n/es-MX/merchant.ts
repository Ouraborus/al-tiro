/**
 * merchant copy namespaces (#194). Re-exported by `../es-MX.ts`, the single import surface.
 */

/**
 * Merchant account (`/alta/acceso`): create the account or sign in before managing a store.
 * A merchant session is one credential per device; it is not the shopper's session.
 */
export const access = {
  title: 'Entrar',
  signIn: {
    heading: 'Entra a Al Tiro',
    lede: 'Compra en tu tienda o administra la tuya. Todo con una sola cuenta.',
    submit: 'Entrar',
    submitting: 'Entrando',
  },
  signUp: {
    heading: 'Crea tu cuenta',
    lede: 'Elige cómo vas a usar Al Tiro. Es tu cuenta para comprar o para vender.',
    submit: 'Crear mi cuenta',
    submitting: 'Creando tu cuenta',
  },
  /**
   * Sign-up only: the API assigns a role to the account, so the choice is made once and the app
   * opens the right home afterwards (ADR-0020). Reviewer and admin accounts are provisioned.
   */
  role: {
    label: '¿Cómo vas a usar Al Tiro?',
    buyer: 'Compro en tiendas',
    buyerHint: 'Escanea, paga con CoDi y sal con tu comprobante.',
    seller: 'Vendo en mi tienda',
    sellerHint: 'Da de alta tu tienda, conecta tus cobros y ve tus ventas.',
  },
  switchToSignUp: 'Todavía no tengo cuenta',
  switchToSignIn: 'Ya tengo cuenta',
  sessionEnded: 'Tu sesión terminó. Entra de nuevo para seguir donde ibas.',
  privacyLink: 'Lee el aviso de privacidad',
  /**
   * Sign in with Google (#117). The button itself is Google's official one, so its text comes
   * from Google; `label` names the region for assistive technology and the rest is ours.
   */
  google: {
    label: 'Continuar con Google',
    connecting: 'Conectando con tu cuenta de Google',
    divider: 'o usa tu correo y contraseña',
    usePassword: 'Entrar con mi contraseña',
    errors: {
      scriptUnavailable: 'No pudimos cargar el botón de Google. Entra con tu correo y contraseña.',
      cancelled:
        'No se completó el inicio con Google. Puedes intentarlo de nuevo o entrar con tu correo y contraseña.',
      invalidToken:
        'Google no pudo confirmar tu cuenta. Vuelve a intentarlo o entra con tu correo y contraseña.',
      providerUnavailable:
        'El servicio de Google no está disponible ahora. Entra con tu correo y contraseña mientras se restablece.',
      accountRequiresPassword:
        'Ese correo ya tiene una cuenta con contraseña. Entra con tu correo y tu contraseña.',
      rateLimited:
        'Hubo varios intentos seguidos. Espera unos minutos y vuelve a intentar. Tu cuenta sigue ahí.',
      offline: 'No hay conexión. Vuelve a intentarlo cuando tengas señal.',
      unavailable:
        'No pudimos entrar con Google en este momento. Inténtalo de nuevo o usa tu correo y contraseña.',
    },
  },
  fields: {
    name: 'Tu nombre',
    nameHint: 'Como quieres que te llamemos',
    email: 'Correo electrónico',
    emailHint: 'Con este correo entras a tu cuenta',
    password: 'Contraseña',
    passwordHint: 'Al menos 10 caracteres. Una frase que recuerdes sirve.',
    showPassword: 'Mostrar la contraseña',
    hidePassword: 'Ocultar la contraseña',
  },
  errors: {
    name: 'Escribe tu nombre (al menos 2 caracteres).',
    email: 'Escribe un correo como nombre@dominio.com.',
    password: 'Escribe tu contraseña.',
    newPassword: 'Tu contraseña necesita al menos 10 caracteres.',
    /** Account and transport failures: the shared error state renders these (ADR-0015). */
    emailTaken: {
      title: 'Ese correo ya tiene una cuenta',
      body: 'Entra con él o usa otro correo para crear otra cuenta.',
    },
    invalidCredentials: {
      title: 'Correo o contraseña no coinciden',
      body: 'Revísalos y vuelve a intentar. Tu cuenta sigue ahí.',
    },
    rateLimited: {
      title: 'Espera un momento',
      body: 'Hubo varios intentos seguidos. Espera unos minutos y vuelve a intentar.',
    },
    offline: {
      title: 'Sin conexión',
      body: 'No hay conexión. Vuelve a intentarlo cuando tengas señal.',
    },
    unavailable: {
      title: 'No pudimos abrir tu cuenta',
      body: 'Algo falló de nuestro lado. Inténtalo de nuevo; si sigue, copia el código de referencia y escríbenos a soporte.',
    },
  },
} as const;

/**
 * Merchant onboarding (`/alta`): a signed-in store owner registers a store, gets an entry QR
 * and can be shopped from immediately. Payments are simulated until step 2 connects pey.
 */
export const merchantOnboarding = {
  title: 'Alta de tienda',
  heading: 'Da de alta tu tienda',
  lede: 'En dos minutos tienes tu QR de entrada. Tus clientes pueden comprar solos.',
  signOut: 'Cerrar sesión',
  name: 'Nombre de la tienda',
  nameHint: 'Como aparece en tu fachada. Por ejemplo: Abarrotes La Esquina',
  branch: 'Sucursal (opcional)',
  branchHint: 'Solo si tienes más de una sucursal',
  submit: 'Crear mi tienda',
  submitting: 'Creando tu tienda',
  /**
   * Optional pointer to the public MCP page (#426). Only for merchants who already use an AI
   * assistant; it is not a step, a field or a way to register the store.
   */
  mcp: {
    text: '¿Usas un asistente de IA? Puede ayudarte a validar tu catálogo y a generar etiquetas de código de barras.',
    link: 'Conoce el servidor MCP',
  },
  /**
   * The merchant's existing stores, read from the API above the create form. The device record
   * is only an offline fallback: a returning merchant on a new phone sees the same list.
   */
  stores: {
    heading: 'Tus tiendas',
    loading: 'Cargando tus tiendas',
    branch: (branch: string) => `Sucursal: ${branch}`,
    openEntry: 'Abrir la entrada',
    connectPayments: 'Conectar mis cobros',
    reviewPayments: 'Revisar mis cobros',
    metrics: 'Ver mis métricas',
    /** The owner renames or archives a store (#385). */
    edit: 'Editar',
    editLabel: (name: string) => `Editar ${name}`,
    archive: 'Archivar',
    archiveLabel: (name: string) => `Archivar ${name}`,
    renamed: (name: string) => `Guardamos los cambios de ${name}.`,
    archived: (name: string) => `Archivaste ${name}. Ya no aparece en Al Tiro.`,
    editSheet: {
      title: 'Editar tienda',
      name: 'Nombre de la tienda',
      branch: 'Sucursal (opcional)',
      hint: 'El código de entrada y tu QR no cambian.',
      nameError: 'Escribe un nombre de 2 a 80 caracteres.',
      save: 'Guardar cambios',
      cancel: 'Cancelar',
      failed: 'No pudimos guardar los cambios. Revisa tu conexión e inténtalo de nuevo.',
    },
    archiveSheet: {
      title: (name: string) => `¿Archivar ${name}?`,
      body: 'Sale del directorio de tiendas y su QR de entrada deja de abrirla. Si conectaste tu cuenta de pey, la desconectamos y borramos tus llaves. Tus ventas y comprobantes se conservan. No se puede deshacer desde la app.',
      reason: 'Motivo (opcional)',
      confirm: 'Archivar tienda',
      cancel: 'Cancelar',
      failed: 'No pudimos archivar la tienda. Revisa tu conexión e inténtalo de nuevo.',
    },
    offline: 'Sin conexión. Esta es la última tienda que diste de alta en este teléfono.',
    retry: 'Intentar de nuevo',
    errors: {
      offline: {
        title: 'Sin conexión',
        body: 'No hay conexión. Vuelve a intentarlo cuando tengas señal.',
      },
      unavailable: {
        title: 'No pudimos cargar tus tiendas',
        body: 'Algo falló de nuestro lado. Inténtalo de nuevo; si sigue, copia el código de referencia y escríbenos a soporte.',
      },
    },
    status: {
      simulated: 'Pagos simulados',
      /** A store outside LIVE_PAYMENT_STORES. HACKATHON(#31): remove after Hackatón México 2026 */
      demo: 'Modo demostración',
      waiting: 'En espera de pey',
      processing: 'En revisión de pey',
      active: 'Cobros activos',
      suspended: 'Cobros en pausa',
      attention: 'Necesita atención',
    },
  },
  errors: {
    /** Field error, shown on the input. */
    name: 'Escribe un nombre de al menos 2 caracteres.',
    /** Transport failures, rendered by the shared error state (ADR-0015). */
    offline: {
      title: 'Sin conexión',
      body: 'No hay conexión. Vuelve a intentarlo cuando tengas señal.',
    },
    unavailable: {
      title: 'No pudimos crear tu tienda',
      body: 'Algo falló de nuestro lado. Inténtalo de nuevo; si sigue, copia el código de referencia y escríbenos a soporte.',
    },
  },
  done: {
    heading: 'Tu tienda está lista',
    body: 'Imprime este QR y ponlo en la entrada. Tus clientes lo escanean y empiezan a comprar.',
    codeLabel: 'Código de entrada',
    connect: 'Conectar mis cobros con pey',
    open: 'Abrir la entrada',
    metrics: 'Ver mis métricas',
    print: 'Imprimir el QR',
    again: 'Dar de alta otra tienda',
    demoNote: 'Tu tienda ya cobra en modo simulado. Conecta tu cuenta de pey para cobrar con CoDi de verdad.',
    /**
     * Instead of `demoNote` for a store outside LIVE_PAYMENT_STORES: nothing to activate.
     * HACKATHON(#31): remove after Hackatón México 2026
     */
    hackathonNote:
      'Es una demostración del Hackatón México 2026. Tus clientes pagan en modo simulado. Puedes recorrer todo el alta. Tus llaves no se envían a pey ni se guardan.',
  },
} as const;

/**
 * `/alta` step 2 (`/alta/pagos/:storeId`): hand Al Tiro the merchant's own pey key and webhook
 * secret once, then follow pey's CoDi activation until the store charges for real.
 */
export const merchantPayments = {
  title: 'Conecta tus cobros',
  heading: 'Conecta tu cuenta de pey',
  lede: 'Los pagos CoDi llegan a tu propia cuenta. Al Tiro nunca toca tu dinero.',
  back: 'Volver al alta',
  metrics: 'Ver mis métricas',
  loading: 'Revisando tu cuenta de pey',
  refresh: 'Revisar de nuevo',
  refreshing: 'Revisando con pey',
  entry: 'Abrir la entrada de mi tienda',
  webhook: {
    heading: 'Pega esta URL en pey',
    body: 'En pey abre Developer, elige tu llave y toca el engrane para configurar el webhook. Pega ahí esta URL:',
    label: 'URL del webhook',
    copy: 'Copiar la URL',
    copied: 'URL copiada',
    copyFailed: 'No pudimos copiar la URL. Mantén presionada la URL para copiarla a mano.',
  },
  fields: {
    apiKey: 'Llave de API de pey',
    apiKeyHint: 'Está en Developer, dentro de tu llave de producción. No la volvemos a mostrar.',
    webhookSecret: 'Secreto del webhook',
    webhookSecretHint:
      'Empieza con whsec_ y aparece al configurar el webhook en pey. No lo volvemos a mostrar.',
    apiKeyId: 'ID de la llave (opcional)',
    apiKeyIdHint: 'El identificador que pey manda en cada webhook. Si no lo tienes, déjalo vacío.',
    bankAccountId: 'Cuenta CoDi (opcional)',
    bankAccountIdHint:
      'El ID de tu cuenta CoDi en pey (empieza con 01…). Sin él no podemos confirmar la activación y tu tienda sigue en modo simulado.',
  },
  submit: 'Guardar y revisar',
  submitting: 'Guardando tus llaves',
  /**
   * Rotation (issue #109): a connected merchant replaces the key and webhook secret. The screen
   * explains the overlap window *before* submitting it.
   */
  rotate: {
    action: 'Cambiar mis llaves',
    heading: 'Cambia tus llaves sin perder cobros',
    points: [
      'Los cobros usan tu llave nueva desde el momento en que la guardamos.',
      'El secreto anterior del webhook sigue aceptando entregas de pagos en curso durante 24 horas. Después se borra solo.',
    ],
    notice:
      'Por seguridad no podemos mostrarte tus llaves actuales. Pega las nuevas. El ID de la llave y el de tu cuenta CoDi se conservan.',
    submit: 'Cambiar mis llaves',
    submitting: 'Cambiando tus llaves',
    cancel: 'Cancelar',
    kept: 'No cambiamos tus llaves. Tus cobros siguen con la llave que tenías.',
    success: (deadline: string) =>
      `Listo. Ya guardamos tu llave nueva. El secreto anterior sigue aceptando pagos en curso hasta el ${deadline}.`,
    successNoDeadline: 'Listo. Ya guardamos tu llave nueva.',
    overlap: (deadline: string) =>
      `El secreto anterior de tu webhook sigue aceptando pagos en curso hasta el ${deadline}.`,
  },
  disconnect: 'Dar de baja mi cuenta de cobro',
  disconnecting: 'Dando de baja tu cuenta',
  disconnectConfirm: {
    heading: '¿Dar de baja tu cuenta?',
    body: 'Borramos tu llave de pey y el secreto del webhook de nuestros servidores. Tu tienda regresa al modo simulado. No se cobra nada a tus clientes. Puedes volver a conectarla cuando quieras.',
    confirm: 'Sí, dar de baja',
    cancel: 'Cancelar',
  },
  saved: 'Guardamos tus llaves de forma segura. Ya no las mostramos.',
  checked: 'Revisamos tu cuenta con pey.',
  errorHeading: 'No pudimos revisar tu cuenta',
  /**
   * Shown before the merchant pastes anything when the store is outside LIVE_PAYMENT_STORES,
   * instead of `activation`. HACKATHON(#31): remove after Hackatón México 2026
   */
  hackathon: {
    heading: 'Demostración del Hackatón México 2026',
    body: 'Al Tiro todavía no procesa pagos reales. Tus clientes pagan en modo simulado. Puedes probar todo el alta. Tus llaves no se envían a pey ni se guardan.',
    submit: 'Probar la conexión',
    submitting: 'Probando la conexión',
    saved: 'Listo. No guardamos tus llaves. En esta demostración no las necesitamos.',
    checked: 'Revisamos tu cuenta de demostración.',
    rotated: 'Listo. Cambiamos tus llaves en la demostración. No las guardamos.',
  },
  activation: {
    heading: 'CoDi tarda hasta 5 días hábiles',
    body: 'Mientras pey activa tu cuenta, tu tienda cobra en modo simulado. Ningún cliente paga de verdad en ese tiempo.',
  },
  states: {
    pending: {
      badge: 'En espera de pey',
      heading: 'Pey está revisando tu cuenta',
      body: 'Cuando pey active tu cuenta CoDi, tus cobros pasan a modo real. Revisa de nuevo en uno o dos días.',
    },
    processing: {
      badge: 'En revisión de pey',
      heading: 'Pey está procesando tu cuenta',
      body: 'La cuenta CoDi todavía no está activa. Revisa de nuevo más tarde.',
    },
    error: {
      badge: 'Necesita atención',
      heading: 'Pey no pudo activar tu cuenta',
      body: 'Revisa en pey que tu cuenta CoDi esté completa y al día. Cuando la corrijas, toca Revisar de nuevo.',
    },
    suspended: {
      badge: 'Cobros en pausa',
      heading: 'Tus cobros están en pausa',
      body: 'No haremos ningún cobro con tus llaves actuales. Revisa tu cuenta en pey y toca Revisar de nuevo. Si tu llave cambió, actualiza tus datos de cobro.',
    },
    /** A store outside LIVE_PAYMENT_STORES. HACKATHON(#31): remove after Hackatón México 2026 */
    restricted: {
      badge: 'Modo demostración',
      heading: 'Tus cobros ya están listos',
      body: 'Tu tienda funciona completa en modo simulado: tus clientes prueban el pago con CoDi y nadie paga de verdad.',
    },
    live: {
      badge: 'Cobros activos',
      heading: 'Ya cobras con CoDi',
      body: 'Tus clientes pagan con CoDi directo a tu cuenta. Los cobros reales ya están encendidos.',
    },
  },
  suspensionReasons: {
    'key-rejected': 'Pey ya no acepta tu llave de API. Cambia tus llaves con una nueva.',
    'account-error': 'Pey reportó un problema con tu cuenta CoDi. Revísala en tu portal de pey.',
    merchant: 'Pusiste tus cobros en pausa. Reactívalos cuando quieras volver a cobrar.',
  },
  errors: {
    webhook: 'No pudimos obtener la URL de tu webhook. Vuelve a intentarlo.',
    apiKey: 'Escribe la llave de API que te dio pey.',
    webhookSecret: 'Escribe el secreto del webhook (empieza con whsec_).',
    offline: 'No hay conexión. Vuelve a intentarlo cuando tengas señal.',
    unavailable: 'No pudimos conectar tu cuenta en este momento. Inténtalo de nuevo.',
    rejected: 'Pey no aceptó esa llave. Revísala en tu portal de pey y vuelve a intentar.',
    provider: 'Pey no está respondiendo. Inténtalo de nuevo en un momento.',
    notConnected: 'Tu tienda todavía no tiene una cuenta conectada.',
    storeNotFound: 'No encontramos esta tienda en tu cuenta.',
  },
} as const;

/** Merchant dashboard (`/panel`): sales, peak hours and exit-check stats of the store. */
export const merchantMetrics = {
  title: 'Mis métricas',
  heading: 'Cómo va tu tienda',
  lede: 'Tus ventas, tus horas más fuertes y las revisiones de salida, sin hojas de cálculo.',
  back: 'Volver al alta',
  loading: 'Cargando tus métricas',
  refresh: 'Actualizar métricas',
  refreshing: 'Actualizando tus métricas',
  updated: 'Métricas actualizadas',
  /** Store switcher, shown only when the merchant owns more than one store. */
  storePicker: {
    label: 'Elige tu tienda',
  },
  /** Link to the catalog of the store on screen (#334). */
  products: 'Productos',
  /**
   * Demonstration data (#108): the seeded fictional store shows a made-up week. The banner labels
   * the numbers below it; it never appears for a real merchant's store.
   */
  demoData: {
    label: 'Datos de demostración',
    body: 'Estas ventas, comprobantes y revisiones son de ejemplo y no cuentan como actividad real.',
  },
  periods: {
    label: 'Periodo',
    today: 'Hoy',
    week: '7 días',
    month: '30 días',
  },
  /**
   * Simulated payments (#397). A live store's real numbers exclude them, so the panel says they
   * do not count as sales; a demo store only makes simulated payments and they are already in its
   * own sales. The line never mixes the two.
   */
  simulated: {
    label: 'Pagos simulados',
    excluded: (count: number) =>
      count === 1
        ? '1 pago simulado en el periodo no cuenta como venta.'
        : `${count.toLocaleString('es-MX')} pagos simulados en el periodo no cuentan como ventas.`,
    included: (count: number) =>
      count === 1
        ? '1 pago simulado en el periodo: en esta tienda de demostración ya está en tus ventas.'
        : `${count.toLocaleString('es-MX')} pagos simulados en el periodo: en esta tienda de demostración ya están en tus ventas.`,
  },
  sales: {
    heading: 'Ventas',
    label: 'Vendiste',
    count: 'Compras',
    transactions: (count: number) => (count === 1 ? '1 compra' : `${count.toLocaleString('es-MX')} compras`),
    average: 'Compra promedio',
    averageHint: 'Lo que gasta en promedio cada cliente.',
  },
  byHour: {
    heading: 'Tus horas más fuertes',
    caption: 'Ventas por hora, en horario de Ciudad de México.',
    peak: (hourLabel: string) => `Tu hora más fuerte es a las ${hourLabel}.`,
    details: 'Ver los datos por hora',
    tableCaption: 'Ventas y compras por hora',
    hour: 'Hora',
    salesColumn: 'Ventas',
    transactionsColumn: 'Compras',
    missingHours: 'Las horas sin ventas no aparecen en la tabla.',
  },
  checks: {
    heading: 'Revisiones en la salida',
    lede: 'Cuando tu personal revisa una compra, registramos si coincidió con el comprobante.',
    total: 'Revisiones',
    matched: 'Coincidieron',
    mismatch: 'No coincidieron',
    rate: 'Tasa de revisión',
    rateValue: (percent: number) => `${percent}%`,
    rateHint: 'Revisiones por cada 100 compras.',
    none: 'Todavía no hay revisiones en este periodo.',
  },
  empty: {
    heading: 'Aún no hay ventas',
    body: 'Cuando un cliente pague con CoDi, su compra aparecerá aquí. Prueba con otro periodo o comparte la entrada de tu tienda.',
  },
  noStore: {
    heading: 'Primero da de alta tu tienda',
    body: 'Las métricas aparecen cuando tu tienda ya vende. Crear tu tienda toma menos de un minuto.',
    action: 'Dar de alta mi tienda',
  },
  /** Load failures, rendered by the shared error state (ADR-0015). */
  errors: {
    offline: {
      title: 'Sin conexión',
      body: 'Revisa tu señal y vuelve a intentarlo. No perdimos nada de lo que ya cargamos.',
    },
    unavailable: {
      title: 'No pudimos cargar tus métricas',
      body: 'Algo falló de nuestro lado. Inténtalo de nuevo; si sigue, copia el código de referencia y escríbenos a soporte.',
    },
    storeNotFound: {
      title: 'No encontramos esta tienda',
      body: 'La tienda no está en tu cuenta. Elige otra o vuelve a dar de alta tu tienda.',
    },
  },
  retry: 'Intentar de nuevo',
} as const;

/**
 * The seller's read-only entry QR of one of their stores (ADR-0022). A seller may own several
 * stores, so the screen names the store and shows the same QR, code and link a shopper uses.
 */
export const merchantEntry = {
  title: 'Entrada de la tienda',
  heading: 'La entrada de tu tienda',
  lede: 'Este es el QR que tus clientes escanean en la puerta. Compártelo o imprímelo.',
  loading: 'Cargando la entrada',
  qrLabel: (store: string) => `QR de entrada de ${store}`,
  codeLabel: 'Código de entrada',
  urlLabel: 'Enlace de la entrada',
  back: 'Volver a mis tiendas',
  missing: {
    title: 'No encontramos esa tienda',
    body: 'No está en tu cuenta o ya no existe. Elige una de tus tiendas e inténtalo de nuevo.',
    action: 'Volver a mis tiendas',
  },
  /** Load failures, rendered by the shared error state (ADR-0015). */
  errors: {
    offline: {
      title: 'Sin conexión',
      body: 'Revisa tu señal y vuelve a intentarlo. No se perdió nada.',
    },
    unavailable: {
      title: 'No pudimos abrir la entrada',
      body: 'Algo falló de nuestro lado. Inténtalo de nuevo; si sigue, copia el código de referencia y escríbenos a soporte.',
    },
  },
  retry: 'Intentar de nuevo',
} as const;

/**
 * The seller's catalog screen (#334): scan a product's barcode and label it with its real name and
 * price. One fast loop per shelf, with the same copy for the new-product and reprice cases.
 */
export const merchantProducts = {
  title: 'Productos',
  heading: 'Productos de tu tienda',
  lede: 'Escanea cada producto y ponle su nombre y precio. Tus clientes lo pueden comprar al instante.',
  loading: 'Cargando tus productos',
  back: 'Volver a mis métricas',
  scan: 'Escanear producto',
  manual: {
    open: 'Escribir código',
    heading: 'Escribe el código',
    label: 'Código de barras',
    hint: 'Los números de abajo del código, sin espacios.',
    submit: 'Buscar producto',
    submitting: 'Buscando',
    /** Names what it closes: a bare "Cerrar" is ambiguous when sheets can stack. */
    close: 'Cerrar el código',
  },
  camera: {
    heading: 'Escanea el código',
    hint: 'Apunta la cámara al código de barras del producto.',
    close: 'Cerrar la cámara',
    denied: 'No pudimos usar la cámara. Revisa el permiso o escribe el código.',
    unavailable: 'La cámara no abrió. Inténtalo de nuevo o escribe el código.',
    retry: 'Intentar de nuevo',
  },
  /** A scanned or typed value that is not a retail barcode (422 `invalid-barcode`). */
  invalidCode: 'Ese código no es válido. Escanéalo de nuevo o escríbelo.',
  sheet: {
    createHeading: 'Producto nuevo',
    editHeading: 'Ya está en tu tienda',
    createBody: 'Este código todavía no está en tu tienda. Escribe su nombre y su precio.',
    editBody: 'Revisa el nombre y guarda el precio que tiene ahora.',
    barcode: 'Código de barras',
    name: 'Nombre del producto',
    nameHint: 'Como aparece en el empaque. Por ejemplo: Leche entera 1 L',
    price: 'Precio',
    priceHint: 'El precio por pieza, como está en el anaquel.',
    saveCreate: 'Agregar producto',
    saveEdit: 'Guardar precio',
    saving: 'Guardando',
    cancel: 'Cancelar',
    close: 'Cerrar',
  },
  /** Soft delete (#386): the product leaves the catalog but its past sales keep resolving. */
  remove: {
    action: 'Quitar del catálogo',
    title: (name: string) => `¿Quitar ${name} del catálogo?`,
    body: 'Ya no se podrá escanear en tu tienda. Las compras pasadas no cambian.',
    confirm: 'Quitar del catálogo',
    cancel: 'Cancelar',
    removing: 'Quitando',
    removed: (name: string) => `Quitaste ${name} del catálogo`,
  },
  validation: {
    name: 'Escribe el nombre del producto.',
    nameLong: 'El nombre puede tener hasta 80 caracteres.',
    priceEmpty: 'Escribe el precio.',
    priceInvalid: 'Escribe un precio como 34.50.',
    priceZero: 'El precio debe ser mayor que cero.',
    priceTooHigh: 'El precio máximo es $99,999.99.',
  },
  /** Success toast: the product and the price now in force, both announced to assistive tech. */
  saved: (name: string, price: string) => `Listo: ${name} a ${price}`,
  recent: {
    heading: 'Cargados hoy',
    empty: 'Los productos que cargues hoy aparecen aquí para cambiar su precio.',
    edit: 'Cambiar precio',
  },
  all: {
    heading: 'Todos los productos',
    empty: 'Todavía no tienes productos. Escanea el primero para empezar.',
  },
  search: {
    label: 'Buscar producto',
    placeholder: 'Nombre o código',
    empty: 'Ningún producto coincide con tu búsqueda.',
  },
  /** Products still missing tax data: they can be sold but not invoiced (#135). */
  missingTax: (count: number) =>
    count === 1
      ? '1 producto necesita datos fiscales para facturar.'
      : `${count.toLocaleString('es-MX')} productos necesitan datos fiscales para facturar.`,
  noStore: {
    heading: 'Primero da de alta tu tienda',
    body: 'Los productos viven en tu tienda. Crearla toma menos de un minuto.',
    action: 'Dar de alta mi tienda',
  },
  noAccess: {
    heading: 'No tienes acceso a esta tienda',
    body: 'Esa tienda no está en tu cuenta. Elige una de tus tiendas e inténtalo de nuevo.',
    action: 'Volver a mis tiendas',
    /** Inline version for the code/manual sheet, where there is no room for the full state. */
    short: 'No tienes acceso a esta tienda. Vuelve a tus tiendas y elige otra.',
  },
  /** `printer` label of a weighed product's price line. */
  perKilo: 'por kg',
  retry: 'Intentar de nuevo',
  /** Load and save failures, rendered by the shared error state (ADR-0015). */
  errors: {
    offline: {
      title: 'Sin conexión',
      body: 'Revisa tu señal y vuelve a intentarlo. No perdimos lo que ya escribiste.',
    },
    unavailable: {
      title: 'No pudimos cargar tus productos',
      body: 'Algo falló de nuestro lado. Inténtalo de nuevo; si sigue, copia el código de referencia y escríbenos a soporte.',
    },
    /** A failed save is not a failed load: the name, price and code are still in the sheet. */
    save: {
      title: 'No pudimos guardar el cambio',
      body: 'Revisa tu conexión y vuelve a intentarlo. Lo que escribiste sigue en la pantalla.',
    },
    /** A failed removal leaves the product in the catalog and the confirmation within reach. */
    remove: {
      title: 'No pudimos quitar el producto',
      body: 'Revisa tu conexión y vuelve a intentarlo. El producto sigue en tu catálogo.',
    },
  },
} as const;

/**
 * The seller's review staff (`/alta/equipo`, #338): list the reviewers, create one, change the
 * stores they may verify in and remove them. The temporary password lives only in the create
 * sheet; once the reviewer is created the screen shows the email to copy, never the password.
 */
export const merchantStaff = {
  title: 'Equipo',
  heading: 'Tu equipo',
  lede: 'Quién revisa los comprobantes en la salida de tus tiendas.',
  back: 'Volver a mis tiendas',
  loading: 'Cargando tu equipo',
  empty: {
    heading: 'Aún no tienes revisores',
    body: 'Agrega a la persona que revisa los comprobantes en la salida de tu tienda.',
  },
  add: 'Agregar revisor',
  /**
   * How many exit checks one reviewer recorded in the audit window. The API uses a seven-day
   * window (`AUDIT_WINDOW_DAYS`); the number is the count it reports, not a local computation.
   */
  checks: (count: number) =>
    count === 1
      ? '1 verificación en los últimos 7 días'
      : `${count.toLocaleString('es-MX')} verificaciones en los últimos 7 días`,
  stores: {
    label: 'Tiendas asignadas',
    none: 'Sin tiendas asignadas',
    edit: 'Tiendas',
    editLabel: (name: string) => `Cambiar las tiendas de ${name}`,
  },
  remove: {
    action: 'Quitar acceso',
    label: (name: string) => `Quitar el acceso a ${name}`,
    title: (name: string) => `¿Quitar a ${name}?`,
    body: 'Su sesión se cierra de inmediato. Su historial de verificaciones se conserva.',
    confirm: 'Quitar acceso',
    cancel: 'Cancelar',
  },
  addSheet: {
    title: 'Agregar revisor',
    lede: 'Crea su cuenta y elige en qué tiendas puede revisar.',
    name: 'Nombre',
    email: 'Correo electrónico',
    password: 'Contraseña temporal',
    passwordHint: 'Al menos 10 caracteres. Compártela solo con tu revisor.',
    showPassword: 'Mostrar la contraseña',
    hidePassword: 'Ocultar la contraseña',
    stores: 'Tiendas donde puede revisar',
    storesHint: 'Si no eliges ninguna, podrá entrar pero no revisar comprobantes todavía.',
    submit: 'Crear revisor',
    submitting: 'Creando revisor',
    cancel: 'Cancelar',
  },
  notice: {
    heading: 'Comparte estos datos con tu revisor',
    body: 'Comparte este correo y la contraseña temporal con tu revisor. Inicia sesión en /entrar.',
    copyEmail: 'Copiar el correo',
    copied: 'Correo copiado',
    copyFailed: 'No pudimos copiar el correo. Escribe el correo a mano.',
    dismiss: 'Cerrar el aviso',
  },
  editSheet: {
    title: (name: string) => `Tiendas de ${name}`,
    lede: 'Elige en qué tiendas puede revisar.',
    submit: 'Guardar tiendas',
    submitting: 'Guardando tiendas',
    cancel: 'Cancelar',
  },
  /** Inline form errors and the shared error state of the list read (ADR-0015). */
  errors: {
    name: 'Escribe su nombre (al menos 2 caracteres).',
    email: 'Escribe un correo como nombre@dominio.com.',
    password: (minimum: number) => `La contraseña temporal necesita al menos ${minimum} caracteres.`,
    emailInUse: 'Este correo ya tiene una cuenta en Al Tiro. Usa otro.',
    offline: {
      title: 'Sin conexión',
      body: 'Revisa tu señal y vuelve a intentarlo. No perdimos nada de lo que ya cargamos.',
    },
    unavailable: {
      title: 'No pudimos cargar tu equipo',
      body: 'Algo falló de nuestro lado. Inténtalo de nuevo; si sigue, copia el código de referencia y escríbenos a soporte.',
    },
  },
  retry: 'Intentar de nuevo',
  /** Polite live-region announcements after a list change. */
  announce: {
    created: (name: string) => `Creamos la cuenta de ${name}.`,
    stores: (name: string) => `Actualizamos las tiendas de ${name}.`,
    removed: (name: string) => `${name} ya no tiene acceso a tus tiendas.`,
  },
} as const;
