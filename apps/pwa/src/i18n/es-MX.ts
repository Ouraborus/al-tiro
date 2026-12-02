/**
 * Every string the shopper or staff sees, in Spanish (es-MX), grouped by feature.
 * Rules and glossary: docs/UX_WRITING.md. Never hard-code copy in components.
 */
export const esMX = {
  app: {
    name: 'Al Tiro',
    tagline: 'Escanea, paga y sal.',
  },

  /** Landing page (`/`): scan the store's QR, or walk into one of the demonstration stores. */
  home: {
    title: 'Escanea el QR de la entrada',
    body: 'Está en la entrada de la tienda. Ábrelo con la cámara de tu teléfono para empezar a comprar.',
    storesTitle: 'Tiendas de demostración',
    storesLede: 'Para probar aquí mismo: una cobra de verdad con CoDi y la otra simula el pago.',
    simulated: 'Pagos simulados',
    live: 'Pagos reales con CoDi',
    merchantLink: '¿Tienes una tienda? Da de alta Al Tiro',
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
    errors: {
      expired: {
        title: 'Tu visita terminó',
        body: 'Escanea de nuevo el QR de la entrada para empezar otra compra.',
        action: 'Volver a la entrada',
      },
      unavailable: 'No pudimos guardar el cambio. Inténtalo de nuevo.',
      offline: 'Sin conexión no podemos cambiar tu carrito. Inténtalo al volver la señal.',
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
    errors: {
      unavailable: 'No pudimos enviar el cobro. Inténtalo de nuevo en un momento.',
      provider: 'El servicio de cobros CoDi no responde. Inténtalo de nuevo en un momento.',
      storeNotConnected: 'Esta tienda todavía no puede cobrar con CoDi. Pide ayuda al personal de apoyo.',
      rejected: 'El cobro no se pudo crear. Revisa tu número e inténtalo de nuevo.',
      offline: 'Sin conexión no podemos enviar el cobro. Inténtalo al volver la señal.',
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
    error: {
      title: 'No pudimos mostrar tu comprobante',
      body: 'Revisa tu conexión e inténtalo de nuevo.',
      action: 'Intentar de nuevo',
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
      network: {
        title: 'No pudimos revisar el comprobante',
        body: 'Revisa tu conexión e inténtalo de nuevo.',
        action: 'Intentar de nuevo',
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
   * Merchant onboarding (`/alta`): a store owner registers, gets an entry QR and can be shopped
   * from immediately. Payments are simulated until a pey account is connected.
   */
  merchantOnboarding: {
    title: 'Alta de tienda',
    heading: 'Da de alta tu tienda',
    lede: 'En dos minutos tienes tu QR de entrada y tus clientes pueden comprar solos.',
    name: 'Nombre de la tienda',
    nameHint: 'Como aparece en tu fachada. Por ejemplo: Abarrotes La Esquina',
    branch: 'Sucursal (opcional)',
    branchHint: 'Solo si tienes varias del mismo negocio',
    submit: 'Crear mi tienda',
    submitting: 'Creando tu tienda',
    errors: {
      name: 'Escribe un nombre de al menos 2 caracteres.',
      offline: 'No hay conexión. Vuelve a intentarlo cuando tengas señal.',
      unavailable: 'No pudimos crear tu tienda en este momento. Inténtalo de nuevo.',
    },
    done: {
      heading: 'Tu tienda está lista',
      body: 'Imprime este QR y ponlo en la entrada. Tus clientes lo escanean y empiezan a comprar.',
      codeLabel: 'Código de entrada',
      open: 'Abrir la entrada',
      print: 'Imprimir el QR',
      again: 'Dar de alta otra tienda',
      demoNote:
        'Los cobros están en modo demostración: no se mueve dinero real hasta conectar tu cuenta de pey.',
    },
  },

  /** App shell: routing fallbacks, connectivity, updates. */
  shell: {
    /** Read by screen readers when a screen is still loading its code. */
    loading: 'Cargando',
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
