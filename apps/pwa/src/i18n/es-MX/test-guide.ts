/**
 * "Guía de pruebas" landing section (#418): the judges' map of the product from the public page.
 * es-MX, "tú"; every route, button label and outcome it quotes exists in the app or in `e2e/`
 * (verified in `landing-test-guide.test.ts` and `e2e/landing.spec.ts`; the PR description lists
 * the file:line evidence for each step). No partner, bank or chain is named as a partner or
 * endorser, and nothing claims savings or speed the hackathon rules cannot back.
 *
 * The test catalog itself lives in `features/landing/test-catalog.ts` (typed data, synced to the
 * demo seed by a unit test); this namespace holds only copy.
 */
export const testGuide = {
  /** The quiet link in the hero, next to "Probar la demo". */
  heroLink: 'Guía de pruebas',
  title: 'Guía de pruebas',
  lede: 'Todo lo que necesitas para recorrer Al Tiro de principio a fin desde tu teléfono, sin leer el repositorio. Elige una tienda, escanea del catálogo y sigue un camino paso a paso.',
  nav: {
    label: 'En esta guía',
    needs: 'Qué necesitas',
    catalog: 'Catálogo',
    paths: 'Caminos',
    trouble: 'Si algo no sale',
  },
  needs: {
    title: 'Qué necesitas',
    items: [
      'Un teléfono con Chrome o Safari y permiso de cámara. Si no puedes usar la cámara, elige "Escribir código" en el escáner.',
      'La dirección pública: al-tiro.onrender.com.',
      'Una de las cuentas de prueba de "Prueba la demo": la misma contraseña abre las cuatro y en /entrar un toque en una cuenta llena el correo y la contraseña.',
      'Para un cobro real con CoDi, la app de tu banco en el mismo teléfono.',
    ],
    storesTitle: 'Las dos tiendas de la demo pública',
    stores: [
      { code: 'demo', name: 'Súper Al Tiro Demo', mode: 'banco simulado: no se mueve dinero.' },
      { code: 'kati', name: 'Kati', mode: 'cobro real con CoDi a la cuenta CoDi que ofrece el Hackatón.' },
    ],
    amount:
      'Lo que se cobra (o se simula) es el monto de "Total a pagar", no el subtotal. Es un monto simbólico que muestra la pantalla y que puede cambiar; cuando el descuento de demostración aplica, verás "Subtotal", "Descuento de demostración" y "Total a pagar".',
  },
  catalog: {
    title: 'Catálogo de prueba',
    lede: 'Productos de la tienda demo. Copia un código, escanea su código de barras desde esta pantalla o abre la hoja para otra pantalla.',
    caption: 'Catálogo de prueba: producto, código, precio, pasillo, tienda y para qué probarlo.',
    columns: {
      product: 'Producto',
      code: 'Código',
      price: 'Precio',
      aisle: 'Pasillo',
      store: 'Tienda',
      probe: 'Para probar',
    },
    copy: {
      /** Accessible names include the visible value (WCAG 2.5.3). */
      code: (code: string) => `Copiar el código ${code}`,
      scale: (weight: string, code: string) => `Copiar el código de ${weight}: ${code}`,
      copied: 'Código copiado',
      fallback: 'No se pudo copiar. El código está seleccionado: cópialo a mano.',
    },
    scaleWeight: (grams: 500 | 1000) => (grams === 1000 ? '1 kg' : '500 g'),
    pricePerKg: (price: string) => `${price}/kg`,
    weightPrice: (weight: string, total: string) => `${weight}: ${total}`,
    probes: {
      'test-item':
        'Artículo de prueba de $1.00, el más barato del catálogo. En kati úsalo para probar un cobro real: lo que se cobra es el monto de "Total a pagar".',
      everyday: 'Compra de uso diario: escanea la leche y el yogurt y revisa el carrito.',
      'requires-check':
        'Escanea uno y verifica la salida: está marcado para revisión y las reglas de riesgo lo revisan con más frecuencia.',
      weighed:
        'Etiqueta de báscula: escanea la de 500 g y la de 1 kg y mira el peso y el precio por kilo en el carrito.',
    },
    /** Visible tag on the two requiresCheck rows, so Path 4 can point at them by name. */
    reviewBadge: 'Revisión',
    storeAria: (store: string) => `Tienda ${store}`,
    unknown: {
      name: 'Código que no existe',
      price: '—',
      aisle: '—',
      probe: 'Escríbelo en la tienda demo: verás "No encontramos este producto".',
    },
    unknownNote:
      'El código que no existe no es de ningún producto: sirve para ver el aviso de "no encontrado" en la tienda demo.',
    katiNote:
      'Cada fila indica en qué tienda está pensada. Todas son de demo; en kati solo están marcados el artículo de $1.00, la leche y el yogurt. Si un código no aparece en una tienda, la app te lo dice: usa demo o el artículo de $1.00.',
    sheet: 'Códigos para escanear desde otra pantalla',
    sheetHint:
      'Hoja imprimible con los códigos de barras del catálogo, sin JavaScript: ábrela en otra pantalla o imprímela.',
  },
  paths: {
    title: 'Caminos de prueba',
    lede: 'Elige un camino; cada paso dice qué hacer y qué debes ver. Los tiempos son aproximados.',
    stepsLabel: 'Pasos',
    expectLabel: 'Debes ver',
    outcomesTitle: 'Resultados que puedes provocar',
    items: [
      {
        id: 'camino-1',
        title: 'Camino 1 · Sin dinero',
        meta: 'Tienda demo · ≈3 min',
        summary: 'Escanea dos productos, paga con el banco simulado y llega al comprobante.',
        steps: [
          {
            action:
              'Abre /s/demo. Si no tienes sesión, entra con la cuenta de comprador y la contraseña de arriba; la app te regresa a la tienda.',
            expect:
              'Llegas directo a /escanear. La pantalla dice "Escanea tus productos" y el chip de la tienda dice "Súper Al Tiro Demo".',
          },
          {
            action:
              'Agrega dos productos: pulsa "Escribir código", escribe 7501055901425 (leche) y pulsa "Agregar producto"; repite con 7501040095177 (yogurt). También puedes escanear sus códigos con la cámara.',
            expect: 'Cada producto se agrega al carrito; el botón "Ver carrito" muestra "2 productos".',
          },
          {
            action: 'Pulsa "Ver carrito" y revisa "Subtotal", "Descuento de demostración" y "Total a pagar".',
            expect:
              'Ves la leche a $28.50 c/u y el yogurt. El botón dice "Pagar" y a su lado ves el monto de "Total a pagar".',
          },
          {
            action:
              'Pulsa el botón de pago, escribe un celular de 10 dígitos en "Tu número celular" y pulsa "Pagar $<monto> con CoDi".',
            expect:
              'Ves "Acepta el cobro en tu banco" y, como la tienda es demo, el bloque "Banco simulado" con "Aprobar pago".',
          },
          {
            action: 'Pulsa "Aprobar pago".',
            expect:
              'Ves "¡Listo, pagado!" y llegas a /comprobante con "¡Listo, al tiro!", el monto pagado y un QR que rota cada 15 segundos: "El código cambia cada 15 segundos: una captura de pantalla no sirve."',
          },
        ],
      },
      {
        id: 'camino-2',
        title: 'Camino 2 · Cobro real',
        meta: 'Tienda Kati · ≈4 min',
        summary: 'Paga con CoDi real desde la app de tu banco y espera la confirmación.',
        steps: [
          {
            action:
              'Abre /s/kati. Si no tienes sesión, entra con la cuenta de comprador; la app te regresa a la tienda.',
            expect: 'Llegas a /escanear, en la tienda Kati.',
          },
          {
            action:
              'Agrega el artículo de prueba: pulsa "Escribir código", escribe 7509990000012 y pulsa "Agregar producto".',
            expect:
              'El carrito muestra "Artículo de prueba ($1)" a $1.00. En el pago, "Total a pagar" es el monto simbólico de la pantalla, no el subtotal; cuando el descuento de demostración aplica, verás también "Descuento de demostración".',
          },
          {
            action:
              'Pulsa el botón de pago, escribe tu celular de 10 dígitos y pulsa "Pagar $<monto> con CoDi".',
            expect:
              'Ves "Acepta el cobro en tu banco" y el tiempo que falta para que venza el cobro. Aquí no hay "Aprobar pago": abre la app de tu banco y acepta el cobro CoDi de Kati.',
          },
          {
            action: 'Espera la confirmación del pago.',
            expect:
              'El pago solo aparece cuando pey confirma el cobro (por el webhook firmado o por reconciliación); no hay botón para marcarlo como pagado. Cuando llega, la pantalla cambia a "¡Listo, al tiro!" con tu comprobante y el QR.',
          },
          {
            action:
              'Si tu banco rechaza el cobro (nos pasó con Banamex, código 0264, con MXN 0.01), el pago no se confirma.',
            expect:
              'No se te cobra nada. Cuando el cobro vence verás "El cobro venció" y "No se te cobró nada"; pulsa "Solicitar el cobro de nuevo". El equipo puede subir el monto simbólico si tu banco lo rechaza; mientras tanto, cambia a la tienda demo.',
          },
        ],
      },
      {
        id: 'camino-3',
        title: 'Camino 3 · Productos por peso',
        meta: 'Tienda demo · ≈2 min',
        summary: 'Escanea etiquetas de báscula y mira el peso y el precio por kilo en el carrito.',
        steps: [
          {
            action:
              'En /s/demo, pulsa "Escribir código" y escribe el código de 500 g del jitomate que está en el catálogo (o escanea esa etiqueta con la cámara).',
            expect: 'La tarjeta del escáner muestra "Jitomate saladet" y $16.45.',
          },
          {
            action: 'Agrega también la etiqueta de 1 kg del mismo producto (el código está en el catálogo).',
            expect:
              'El carrito suma la segunda etiqueta con su peso y precio, y el total del carrito se actualiza.',
          },
          {
            action: 'Abre "Ver carrito".',
            expect:
              'Ves "500 g · $32.90/kg", la etiqueta "Pesado en tienda" y el total a pagar; cuando el descuento de demostración aplica, verás también "Descuento de demostración".',
          },
        ],
      },
      {
        id: 'camino-4',
        title: 'Camino 4 · Revisión de salida',
        meta: 'Cuenta de revisor · ≈3 min',
        summary: 'Verifica un comprobante de la tienda demo y provoca los avisos de la salida.',
        steps: [
          {
            action: 'Completa el Camino 1 en la tienda demo y deja el comprobante abierto en /comprobante.',
            expect: 'Tienes el QR del comprobante en pantalla; cambia cada 15 segundos.',
          },
          {
            action: 'Cierra sesión, entra con revisor@al-tiro.mx y la contraseña de arriba, y abre /staff.',
            expect: 'Ves "Verificas en Súper Al Tiro Demo" y el enlace "Verificar comprobante".',
          },
          {
            action: 'Pulsa "Verificar comprobante" y apunta la cámara al QR del comprobante.',
            expect:
              'Ves "Escanea el comprobante" y "Buscando el QR"; al leerlo, la pantalla muestra el resultado.',
          },
        ],
        outcomes: [
          {
            title: 'Puede pasar (comprobante válido)',
            how: 'Es el resultado normal de un comprobante de la tienda demo que nadie ha escaneado: verás "Puede pasar" y "Comprobante válido y revisión completa."',
          },
          {
            title: 'Revisión rápida',
            how: 'Las reglas de riesgo la deciden y no es segura. Para aumentar la probabilidad, compra un producto marcado con "Revisión" en el catálogo y verifica ese comprobante; si sale "Puede pasar", prueba con una compra nueva. Cuando aparezca, elige "Todo coincide" (pasa a "Puede pasar") o "No coincide" (verás "Pide apoyo al encargado con el comprobante a la vista.").',
          },
          {
            title: 'Este comprobante ya se escaneó',
            how: 'Vuelve a escanear el QR que esté en pantalla del mismo comprobante después de verificarlo; verás "Este comprobante ya se escaneó" y la hora de la primera revisión.',
          },
          {
            title: 'Este comprobante es de otra tienda',
            how: 'Con la cuenta revisor@al-tiro.mx (ligada a la tienda demo), escanea un comprobante de Kati (primero completa el Camino 2).',
          },
        ],
      },
      {
        id: 'camino-5',
        title: 'Camino 5 · Tu propia tienda',
        meta: 'Cuenta de vendedor · ≈6 min',
        summary: 'Crea una tienda, carga un producto, agrega a tu revisor y vende en modo simulado.',
        steps: [
          {
            action:
              'Abre /alta y pulsa "Todavía no tengo cuenta". Elige "Vendo en mi tienda", escribe tu nombre, correo y una contraseña de 10 caracteres o más, y pulsa "Crear mi cuenta".',
            expect: 'Llegas a "Da de alta tu tienda".',
          },
          {
            action: 'Escribe el nombre de la tienda y pulsa "Crear mi tienda".',
            expect:
              'Ves "Tu tienda está lista" con el QR, el código de entrada, "Imprimir el QR" y "Conectar mis cobros con pey". La tienda nueva cobra en modo simulado.',
          },
          {
            action:
              'Abre /panel/productos (o /panel y entra a "Productos") y agrega un producto: pulsa "Escribir código", escribe un código de barras válido que no esté en tu tienda (por ejemplo, 96385074), pulsa "Buscar producto", escribe su nombre y su precio, y pulsa "Agregar producto".',
            expect:
              'Ves "Listo:" con el nombre y el precio. Toca la fila del producto para renombrarlo ("Guardar precio") y, en ese mismo diálogo, pulsa "Quitar del catálogo" y confirma.',
          },
          {
            action:
              'Abre /alta/equipo, pulsa "Agregar revisor", escribe nombre, correo y contraseña temporal, marca tu tienda y pulsa "Crear revisor".',
            expect:
              'Ves "Comparte estos datos con tu revisor" con el correo y el aviso de que inicie sesión en /entrar. Guarda la contraseña temporal que escribiste.',
          },
          {
            action:
              'Cierra sesión, entra como comprador y abre la tienda con el código de "Tu tienda está lista" (también está en /tiendas). Agrega un producto: el catálogo de demostración se copió a tu tienda, así que puedes escanear la leche 7501055901425; paga y pulsa "Aprobar pago".',
            expect: 'Llegas a "¡Listo, al tiro!" con tu comprobante.',
          },
          {
            action:
              'Cierra sesión, inicia con el correo y la contraseña temporal del revisor y, en /staff, pulsa "Verificar comprobante" y escanea el QR del comprobante.',
            expect:
              'El revisor ve la tienda que le asignaste y el resultado de la verificación: "Puede pasar" o "Revisión rápida" según las reglas de riesgo.',
          },
          {
            action: 'Cierra sesión, entra como vendedor y abre /panel.',
            expect:
              'Ves la venta en "Cómo va tu tienda": una compra y su monto. La tienda es una demostración del Hackatón: el pago fue simulado y no se movió dinero.',
          },
        ],
      },
      {
        id: 'camino-6',
        title: 'Camino 6 · Vista de plataforma',
        meta: 'Cuenta de administración · ≈1 min',
        summary: 'Mira las tiendas, las ventas y las cuentas desde la vista de administración.',
        steps: [
          {
            action: 'Cierra sesión y entra con admin@al-tiro.mx y la contraseña de arriba.',
            expect:
              'Llegas a /admin, "Administración", con el aviso "Todas las tiendas y sus números. Esta vista es de solo lectura."',
          },
          {
            action: 'Revisa "Resumen", "Tiendas", "Vendedores y tiendas" y "Revisores".',
            expect:
              'Ves cada tienda con su dueño, código de entrada, modo de cobro, ventas y revisiones. Los contactos de las cuentas reales aparecen ocultos (por ejemplo, v•••@example.com); las cuentas de prueba, completas.',
          },
        ],
        note: 'La vista es de consulta: no edita tiendas ni cuentas. Su único cambio es "Archivar tienda", para apoyo con tiendas de prueba.',
      },
    ],
  },
  trouble: {
    title: 'Si algo no sale',
    lede: 'Cada aviso dice qué pasó y qué hacer. Estos son los que más se ven.',
    items: [
      {
        problem: 'Sin permiso de cámara',
        fix: 'Verás "No tenemos acceso a la cámara". Actívala en los ajustes del navegador o elige "Escribir código" para teclear el número de cada producto.',
      },
      {
        problem: 'Un código no aparece',
        fix: 'Verás "No encontramos este producto". Prueba con otro código del catálogo (por ejemplo, el artículo de $1.00) o usa la tienda demo; el personal de apoyo también puede agregarlo a tu carrito.',
      },
      {
        problem: 'La cámara no lee el código',
        fix: 'Verás "No pudimos leer el código". Acerca un poco el producto o elige "Escribir código".',
      },
      {
        problem: 'El cobro vence',
        fix: 'Verás "El cobro venció" y "No se te cobró nada". Pulsa "Solicitar el cobro de nuevo" cuando quieras.',
      },
      {
        problem: 'Tu banco rechaza un monto muy pequeño',
        fix: 'Nos pasó con Banamex, código 0264, con MXN 0.01. El cobro no se confirma y, al vencer, verás "El cobro venció" y "No se te cobró nada". Si tu banco lo rechaza, el equipo puede subir el monto simbólico en Render; mientras tanto, cambia a la tienda demo.',
      },
      {
        problem: 'Sin conexión',
        fix: 'El escáner guarda el producto ("Guardado sin conexión") y lo agrega cuando vuelve la señal. Para pagar sí necesitas conexión: en el pago verás "Para pagar necesitas conexión. Tu carrito está guardado." Si abres la entrada sin señal, verás "Necesitas conexión para entrar".',
      },
    ],
  },
} as const;
