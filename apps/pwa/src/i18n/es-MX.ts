/**
 * Every string the shopper or staff sees, in Spanish (es-MX), grouped by feature.
 * Rules and glossary: docs/UX_WRITING.md. Never hard-code copy in components.
 */
export const esMX = {
  app: {
    name: 'Al Tiro',
    tagline: 'Escanea, paga y sal.',
  },

  /**
   * Shared error UI (`src/app/errors/`). Screens keep the copy for their own failures; this is
   * what every error shares: the fallback wording when a screen has none, the support reference
   * and the last-resort screen for a bug. Rules: `docs/UX_WRITING.md`, ADR-0015.
   */
  errorSystem: {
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
      continue: 'Continuar',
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
      'not-found': {
        title: 'No encontramos esto',
        body: 'Puede que ya no exista. Escanea el QR de la entrada para empezar de nuevo.',
        action: 'Ir al inicio',
      },
      conflict: {
        title: 'Tu compra cambió',
        body: 'Actualiza la pantalla para ver el estado más reciente.',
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
  },

  /** Landing page (`/`): scan the store's QR, or walk into one of the demonstration stores. */
  home: {
    title: 'Escanea el QR de la entrada',
    body: 'Está en la entrada de la tienda. Ábrelo con la cámara de tu teléfono para empezar a comprar.',
    storesTitle: 'Tiendas de demostración',
    storesLede: 'Para probar aquí mismo: una cobra de verdad con CoDi y la otra simula el pago.',
    /** The list could not be read; the screen keeps working, this is the way back. */
    storesError:
      'No pudimos cargar las tiendas de demostración. Escanea el QR de la entrada o inténtalo de nuevo.',
    storesRetry: 'Reintentar',
    simulated: 'Pagos simulados',
    live: 'Pagos reales con CoDi',
    merchantLink: '¿Tienes una tienda? Da de alta Al Tiro',
    privacyLink: 'Aviso de privacidad',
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
    /** Only for stores that collect with the simulated provider: nobody is charged here. */
    demoNote: {
      badge: 'Pago simulado',
      body: 'No se te cobra nada.',
    },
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
    merchantLink: '¿Tienes una tienda? Da de alta Al Tiro',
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

  /** Screen 2: scanning products with the camera (`/escanear`). */
  scanner: {
    title: 'Escanear',
    heading: 'Escanea tus productos',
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
      locked: {
        title: 'Tu pago está en curso',
        body: 'Termina o cancela el pago para seguir escaneando.',
        action: 'Ir al pago',
      },
      unavailable: {
        title: 'No pudimos agregar el producto',
        body: 'Algo falló de nuestro lado. Escanéalo de nuevo en un momento.',
        action: 'Seguir escaneando',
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
      body: 'Se pesan en el área de empaque. El personal de apoyo les pone una etiqueta con el precio: escanéala como cualquier producto.',
      action: 'Entendido',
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
  },

  /** Screen 3: reviewing the cart before paying (`/carrito`). */
  cart: {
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
    quantityChanged: (name: string, quantity: number, total: string) =>
      `${name}: ${quantity}. Total de tu carrito: ${total}.`,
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
      body: 'Pésala en el área de empaque antes de pagar. El personal de apoyo le pone la etiqueta.',
    },
    savedCopy: 'Sin conexión. Este es tu carrito guardado en el teléfono.',
    locked: {
      title: 'Tienes un pago en curso',
      body: 'Para cambiar tu carrito, termina o cancela el pago.',
      action: 'Ir al pago',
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
        title: 'Sin conexión no guardamos el cambio',
        body: 'Tu carrito sigue en el teléfono. Lo intentamos de nuevo en cuanto vuelva la señal.',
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
  },

  /** Screen 4: paying with CoDi (`/pagar`). */
  checkout: {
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
    sending: 'Enviando el cobro',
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
          'Abre la app del banco: a veces el aviso no aparece, pero el cobro sí está ahí.',
          'Si no llega, deja que venza y envíalo de nuevo. No se te cobra nada.',
        ],
        close: 'Entendido',
      },
    },
    paid: {
      heading: '¡Listo, pagado!',
      body: 'Tu banco confirmó el pago. Ahora te mostramos tu comprobante de compra.',
      action: 'Ver comprobante',
    },
    expired: {
      heading: 'El cobro venció',
      body: 'No se te cobró nada. Puedes enviarlo de nuevo cuando quieras.',
      retry: 'Enviar cobro de nuevo',
    },
    failed: {
      heading: 'El pago no se completó',
      body: 'Tu banco no aceptó el cobro y no se te cobró nada. Revisa tu app del banco o inténtalo de nuevo.',
      retry: 'Intentar de nuevo',
    },
    /**
     * A charge that could not be sent. Each one is a section-level error state below the ticket:
     * what happened, what to do now, and the reference code to show staff (ADR-0015). The field
     * error in `phone.invalid` is only for the number itself.
     */
    errors: {
      offline: {
        title: 'Sin conexión no salió el cobro',
        body: 'Tu carrito está guardado en el teléfono. Lo intentamos de nuevo en cuanto vuelva la señal.',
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
        title: 'Revisa tu número y vuelve a intentar',
        body: 'El cobro no se pudo enviar y no se te cobró nada. Corrige tu número celular si hace falta.',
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
    demo: {
      title: 'Modo demostración',
      body: 'No hay un banco conectado: responde tú por él.',
      approve: 'Aprobar pago',
      reject: 'Rechazar',
      expire: 'Dejar vencer',
    },
  },

  /** Screen 5: the digital receipt that staff scan at the exit (`/comprobante`). */
  exitPass: {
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
      paid: 'Pagado',
      reference: 'Referencia',
      validUntil: 'Válido hasta',
    },
    items: (count: number) => (count === 1 ? '1 producto' : `${count} productos`),
    showItems: (count: number) => `Ver lo que compraste (${count})`,
    unitLine: (quantity: number, price: string) => `${quantity} × ${price}`,
    offline: 'Sin conexión. El código se actualiza en cuanto vuelva la señal.',
    finish: 'Volver al inicio',
    notReady: {
      title: 'Tu comprobante aparece al confirmar el pago',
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
        title: 'Sin conexión no pudimos abrir tu comprobante',
        body: 'Tu compra sigue pagada. En cuanto vuelva la señal mostramos tu comprobante.',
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
  },

  /**
   * Staff screens (`/staff`): sign in at the counter and verify a shopper's digital receipt at the
   * exit. Written for someone standing in a store, one hand on the phone, shopper waiting.
   */
  staff: {
    title: 'Personal',
    signIn: {
      title: 'Entrar como personal',
      heading: 'Entra como personal',
      lede: 'Pide el código de tienda y el PIN a quien abrió la caja.',
      storeCode: 'Código de tienda',
      storeCodeHint: 'Está en el QR de la entrada. Por ejemplo: demo',
      pin: 'PIN',
      pinHint: 'De 4 a 8 dígitos',
      submit: 'Entrar',
      submitting: 'Entrando',
      errors: {
        invalid: 'Ese código o PIN no coinciden. Revísalos y vuelve a intentar.',
        rateLimited:
          'Hubo varios intentos seguidos. Espera unos minutos y vuelve a intentar; si sigue, avisa a tu encargado.',
        offline: 'No hay conexión. Vuelve a intentarlo cuando tengas señal.',
        unavailable: 'No pudimos entrar en este momento. Inténtalo de nuevo.',
      },
    },
    home: {
      title: 'Personal',
      heading: (store: string) => `Personal de apoyo · ${store}`,
      lede: 'Desde aquí verificas el comprobante de cada cliente en la salida.',
      verify: 'Verificar comprobante',
      verifyHint: 'Escanea el comprobante del cliente',
      signOut: 'Cerrar sesión',
      checks: {
        title: 'Tus revisiones',
        body: 'Últimos 7 días',
        none: 'Aún no has revisado ninguna bolsa.',
        line: (checks: number, mismatches: number) =>
          checks === 1
            ? `1 revisión · ${mismatches === 1 ? '1 diferencia' : 'sin diferencias'}`
            : `${checks} revisiones · ${mismatches === 1 ? '1 diferencia' : `${mismatches} diferencias`}`,
      },
    },
    verify: {
      title: 'Verificar comprobante',
      heading: 'Escanea el comprobante',
      lede: 'Apunta la cámara al QR del comprobante del cliente.',
      back: 'Volver',
      starting: 'Abriendo la cámara',
      scanning: 'Buscando el QR',
      verifying: 'Revisando el comprobante',
      scanAgain: 'Escanear otro',
      cameraErrors: {
        denied: {
          title: 'Sin permiso para la cámara',
          body: 'Activa la cámara para Al Tiro en los ajustes del teléfono e inténtalo de nuevo.',
          action: 'Intentar de nuevo',
        },
        unsupported: {
          title: 'Este teléfono no puede leer el QR',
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
          action: 'Escanear otro',
        },
        rateLimited: {
          title: 'Espera un momento',
          body: 'Hubo varios intentos seguidos. Espera un momento y vuelve a escanear.',
          action: 'Escanear otro',
        },
      },
      sessionLost: {
        title: 'Tu sesión terminó',
        body: 'Entra de nuevo con tu código de tienda y tu PIN.',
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
        },
        expired: {
          title: 'Este pase venció',
          body: 'La compra está pagada, pero el pase ya no es válido. Pide apoyo al encargado.',
        },
        'other-store': {
          title: 'Este pase es de otra tienda',
          body: 'No corresponde a esta sucursal. Pide apoyo al encargado.',
        },
        'not-paid': {
          title: 'Esta compra no está pagada',
          body: 'No dejes pasar al cliente. Pide apoyo al encargado.',
        },
        forged: {
          title: 'Este pase no es de Al Tiro',
          body: 'No podemos verificarlo. Pide apoyo al encargado.',
        },
        'stale-qr': {
          title: 'Este código ya cambió',
          body: 'Es una captura de pantalla o un código viejo. Pide el código en pantalla.',
        },
        'not-found': {
          title: 'No encontramos esta compra',
          body: 'El pase parece de Al Tiro pero no está en el sistema. Pide apoyo al encargado.',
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
        body: 'Cuenta los productos de la bolsa contra esta lista.',
        items: (count: number) => (count === 1 ? '1 producto' : `${count} productos`),
        unitLine: (quantity: number, price: string) => `${quantity} × ${price}`,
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
      },
    },
  },

  /**
   * Merchant account (`/alta/acceso`): create the account or sign in before managing a store.
   * A merchant session is one credential per device; it is not the shopper's session.
   */
  merchantAuth: {
    title: 'Entra a tu cuenta',
    signIn: {
      heading: 'Entra a tu cuenta',
      lede: 'Administra tus tiendas y conecta tus cobros con CoDi.',
      submit: 'Entrar',
      submitting: 'Entrando',
    },
    signUp: {
      heading: 'Crea tu cuenta',
      lede: 'Con tu cuenta das de alta tu tienda y conectas tus cobros.',
      submit: 'Crear mi cuenta',
      submitting: 'Creando tu cuenta',
    },
    switchToSignUp: 'Todavía no tengo cuenta',
    switchToSignIn: 'Ya tengo cuenta',
    sessionEnded: 'Tu sesión terminó. Entra de nuevo para seguir con tu tienda.',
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
          'Ese correo ya tiene una cuenta con contraseña. Entra con tu correo y tu contraseña para abrir tu cuenta.',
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
        title: 'Ese correo o esa contraseña no coinciden',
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
  },

  /**
   * Merchant onboarding (`/alta`): a signed-in store owner registers a store, gets an entry QR
   * and can be shopped from immediately. Payments are simulated until step 2 connects pey.
   */
  merchantOnboarding: {
    title: 'Alta de tienda',
    heading: 'Da de alta tu tienda',
    lede: 'En dos minutos tienes tu QR de entrada y tus clientes pueden comprar solos.',
    signOut: 'Cerrar sesión',
    name: 'Nombre de la tienda',
    nameHint: 'Como aparece en tu fachada. Por ejemplo: Abarrotes La Esquina',
    branch: 'Sucursal (opcional)',
    branchHint: 'Solo si tienes varias del mismo negocio',
    submit: 'Crear mi tienda',
    submitting: 'Creando tu tienda',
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
        waiting: 'En espera de pey',
        processing: 'En proceso',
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
      demoNote:
        'Tu tienda ya cobra en modo simulado. Conecta tu cuenta de pey para cobrar con CoDi de verdad.',
    },
  },

  /**
   * `/alta` step 2 (`/alta/pagos/:storeId`): hand Al Tiro the merchant's own pey key and webhook
   * secret once, then follow pey's CoDi activation until the store charges for real.
   */
  merchantPayments: {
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
        'Por seguridad no podemos mostrarte tus llaves actuales. Pega las nuevas; el ID de la llave y el de tu cuenta CoDi se conservan.',
      submit: 'Cambiar mis llaves',
      submitting: 'Cambiando tus llaves',
      cancel: 'Mejor no',
      kept: 'No cambiamos tus llaves. Tus cobros siguen con la llave que tenías.',
      success: (deadline: string) =>
        `Listo. Ya guardamos tu llave nueva. El secreto anterior sigue aceptando pagos en curso hasta el ${deadline}`,
      successNoDeadline: 'Listo. Ya guardamos tu llave nueva.',
      overlap: (deadline: string) =>
        `El secreto anterior de tu webhook sigue aceptando pagos en curso hasta el ${deadline}`,
    },
    disconnect: 'Dar de baja mi cuenta de cobro',
    disconnecting: 'Dando de baja tu cuenta',
    disconnectConfirm: {
      heading: '¿Dar de baja tu cuenta de cobro?',
      body: 'Borramos tu llave de pey y el secreto del webhook de nuestros servidores. Tu tienda regresa al modo simulado y no se cobra nada a tus clientes. Puedes volver a conectarla cuando quieras.',
      confirm: 'Sí, dar de baja',
      cancel: 'Mejor no',
    },
    saved: 'Guardamos tus llaves de forma segura. Ya no las mostramos.',
    checked: 'Revisamos tu cuenta con pey.',
    errorHeading: 'No pudimos revisar tu cuenta',
    activation: {
      heading: 'La activación de CoDi tarda hasta 5 días hábiles',
      body: 'Mientras pey activa tu cuenta, tu tienda cobra en modo simulado. Ningún cliente paga de verdad en ese tiempo.',
    },
    states: {
      pending: {
        badge: 'En espera de pey',
        heading: 'Pey está revisando tu cuenta',
        body: 'Cuando pey active tu cuenta CoDi, tus cobros pasan a modo real. Revisa de nuevo en uno o dos días.',
      },
      processing: {
        badge: 'En proceso',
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
        heading: 'Tu cobro con CoDi está en pausa',
        body: 'No haremos ningún cobro con tus llaves actuales. Revisa tu cuenta en pey y toca Revisar de nuevo. Si tu llave cambió, actualiza tus datos de cobro.',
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
  },

  /** Merchant dashboard (`/panel`): sales, peak hours and exit-check stats of the store. */
  merchantMetrics: {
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
    periods: {
      label: 'Periodo',
      today: 'Hoy',
      week: '7 días',
      month: '30 días',
    },
    sales: {
      heading: 'Ventas',
      label: 'Vendiste',
      count: 'Compras',
      transactions: (count: number) =>
        count === 1 ? '1 compra' : `${count.toLocaleString('es-MX')} compras`,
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
      lede: 'Cuando tu personal revisa una bolsa, registramos si coincidió con el comprobante.',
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
  },

  /**
   * Public privacy notice (`/privacidad`, #118). Describes what the system keeps today, checked
   * against the schema and services; the proposed shopper records of ADR-0005 are not here until
   * they exist. Also the privacy policy URL of the Google consent screen. Change the version and
   * date with every edit.
   */
  privacy: {
    title: 'Aviso de privacidad',
    lede: 'Qué datos usa Al Tiro, para qué, con quién los compartimos y cómo pedir que los borremos.',
    version: 'Versión 1.0, actualizada el 2 de diciembre de 2026',
    sections: [
      {
        title: 'Quién es responsable',
        paragraphs: [
          'El responsable de tus datos es el Equipo Al Tiro, participante de Hackatón México 2026, en la Ciudad de México.',
          'Al Tiro es el software con el que una tienda cobra con CoDi y entrega comprobantes de compra. La tienda es quien vende: Al Tiro no vende productos ni recibe el dinero de las ventas.',
        ],
        items: [],
      },
      {
        title: 'Si compras en una tienda',
        paragraphs: [],
        items: [
          'Tu número de celular, solo para enviar el cobro CoDi a tu banco. Viaja a pey y a tu banco para ese cobro y no lo guardamos en nuestros servidores. Si pides que lo recordemos, se queda solo en tu teléfono.',
          'Tu compra: artículos, cantidades, montos, fecha, tienda y la referencia del pago. Se guarda sin tu nombre ni tu celular, para emitir tu comprobante y para que la tienda lleve sus ventas.',
          'Las revisiones rápidas a la salida: si hubo revisión y su resultado, ligados al comprobante.',
        ],
      },
      {
        title: 'Si tienes una tienda',
        paragraphs: [],
        items: [
          'Tu nombre y tu correo, para identificar tu cuenta.',
          'Tu contraseña, guardada como un código que no se puede revertir. Nadie puede leerla, ni nosotros.',
          'Si entras con Google: tu nombre, tu correo verificado y el identificador de tu cuenta de Google. Google no nos da tu contraseña ni acceso a tu correo, tus contactos o tus archivos.',
          'Los datos de tu tienda: nombre, sucursal, productos y ventas.',
          'Las llaves de tu cuenta de pey, guardadas cifradas. Solo sirven para crear los cobros de tu tienda en tu propia cuenta.',
        ],
      },
      {
        title: 'Datos técnicos',
        paragraphs: [],
        items: [
          'Una cookie de sesión cuando entras a tu cuenta de tienda. Es necesaria para mantenerte dentro.',
          'Lo que la app guarda en tu teléfono: tu visita a la tienda, los productos que escaneaste sin señal y tus preferencias.',
          'La dirección IP desde la que intentas entrar a una cuenta, para frenar intentos repetidos. Se borra sola en una hora o menos.',
          'No usamos cookies de publicidad ni herramientas de rastreo.',
        ],
      },
      {
        title: 'Lo que no recabamos',
        paragraphs: [],
        items: [
          'Datos bancarios: números de cuenta, CLABE, tarjetas o saldos. El pago ocurre entre tu banco y la cuenta de la tienda.',
          'Imágenes de la cámara: el código de barras se lee en tu teléfono y la imagen no se envía.',
          'Datos biométricos, tu ubicación ni tus contactos.',
          'Datos de menores de edad: el servicio no está dirigido a menores.',
        ],
      },
      {
        title: 'Para qué los usamos',
        paragraphs: [
          'No usamos tus datos para publicidad ni los vendemos. Si algún día quisiéramos usarlos para algo más, te pediríamos permiso antes.',
        ],
        items: [
          'Enviar el cobro CoDi y confirmar el pago.',
          'Emitir tu comprobante de compra y verificarlo a la salida.',
          'Dar acceso a las cuentas de tienda y protegerlas de accesos no autorizados.',
          'Mostrar a cada tienda las métricas de sus propias ventas.',
        ],
      },
      {
        title: 'Con quién los compartimos',
        paragraphs: [],
        items: [
          'Tu banco y el sistema CoDi de Banco de México: el cobro y tu número, para que lo autorices.',
          'pey, el proveedor de la API de CoDi: los datos del cobro, para procesarlo y avisarnos cuando se pague.',
          'La tienda donde compras: sus ventas, incluidos tus comprobantes en esa tienda.',
          'Google, solo si eliges entrar con Google, para confirmar tu cuenta.',
          'Render, el servicio que aloja nuestros servidores y guarda la información por nuestra cuenta.',
        ],
      },
      {
        title: 'Cuánto tiempo los guardamos',
        paragraphs: [],
        items: [
          'Compras, comprobantes y cuentas de tienda: mientras el servicio esté activo o hasta que pidas borrarlos.',
          'Sesiones de tienda: se borran al vencer.',
          'Intentos de acceso: se borran al terminar el plazo de protección.',
        ],
      },
      {
        title: 'Cómo los protegemos',
        paragraphs: [],
        items: [
          'Todo viaja cifrado (HTTPS).',
          'Cada tienda solo ve sus propias ventas.',
          'No escribimos números de celular ni contraseñas en los registros del sistema.',
        ],
      },
      {
        title: 'Tus derechos',
        paragraphs: [
          'Puedes pedir en cualquier momento ver, corregir o borrar tus datos, u oponerte a que los usemos (derechos ARCO), y retirar tu consentimiento. Escríbenos con tu nombre, lo que quieres pedir y, si es sobre una compra, la tienda y la fecha.',
          'Te respondemos en un máximo de 20 días hábiles. Si no quedas conforme, puedes acudir a la autoridad de protección de datos.',
        ],
        items: [],
      },
      {
        title: 'Cambios a este aviso',
        paragraphs: [
          'Publicaremos cualquier cambio en esta página, con nueva fecha y versión. Si cambian los fines, te pediremos tu consentimiento de nuevo.',
        ],
        items: [],
      },
    ],
    contact: {
      title: 'Contacto',
      body: 'Para dudas o para ejercer tus derechos, escríbenos a',
      email: '1222eca@gmail.com',
    },
    home: 'Ir al inicio',
  },

  /** App shell: routing fallbacks, connectivity, updates. */
  shell: {
    /** Read by screen readers when a screen is still loading its code. */
    loading: 'Cargando',
    /**
     * The app menu (#155), reachable from the top of every screen. The merchant destinations
     * only show while this device has a merchant session.
     */
    menu: {
      open: 'Abrir el menú',
      title: 'Menú',
      close: 'Cerrar el menú',
      home: 'Inicio',
      homeHint: 'Ver las tiendas y empezar una compra',
      merchant: 'Mis tiendas',
      merchantHint: 'Revisa el QR de tu tienda y sus cobros',
      merchantGuest: 'Para comercios',
      merchantGuestHint: 'Da de alta tu tienda y cobra con CoDi',
      panel: 'Panel de ventas',
      panelHint: 'Ventas, horas pico y revisiones',
      staff: 'Personal de apoyo',
      staffHint: 'Entra para verificar comprobantes',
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
          ? 'Tu visita terminó y el producto que escaneaste sin conexión no se agregó. Escanea de nuevo el QR de la entrada.'
          : `Tu visita terminó y ${count} productos que escaneaste sin conexión no se agregaron. Escanea de nuevo el QR de la entrada.`,
      /** A scan kept offline that the server refused when the connection returned (#157). */
      rejected: (count: number) =>
        count === 1
          ? 'Un producto que escaneaste sin conexión no se agregó. Escanéalo de nuevo.'
          : `${count} productos que escaneaste sin conexión no se agregaron. Escanéalos de nuevo.`,
    },
    update: {
      ready: 'Hay una versión nueva. Se usará la próxima vez que abras Al Tiro.',
    },
  },
} as const;

export type Strings = typeof esMX;
