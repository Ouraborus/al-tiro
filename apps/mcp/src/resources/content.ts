/**
 * Static merchant-facing resources for phase 1 of the Al Tiro MCP server (#34).
 *
 * They are concise es-MX summaries built from docs/MERCHANT_ONBOARDING.md,
 * docs/integrations/pey.md and docs/BUSINESS_MODEL.md, bundled into the package at build time.
 * Keep them free of credentials and of claims the product does not make.
 */
export interface ResourceDocument {
  readonly uri: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly mimeType: 'text/markdown';
  readonly text: string;
}

export const MERCHANT_ONBOARDING_RESOURCE: ResourceDocument = {
  uri: 'al-tiro://docs/merchant-onboarding',
  name: 'merchant-onboarding',
  title: 'Requisitos para dar de alta tu tienda en Al Tiro',
  description:
    'Pasos y requisitos para registrar una tienda, conectar tu cuenta CoDi y cargar tu catálogo en Al Tiro.',
  mimeType: 'text/markdown',
  text: `# Requisitos para dar de alta tu tienda en Al Tiro

Al Tiro es software de autoservicio y gestión para tiendas que aceptan CoDi. Una tienda nueva
empieza en modo demostración para que puedas probar el flujo con pagos simulados sin credenciales.

## 1. Antes de empezar

- Ser persona física con actividad empresarial o persona moral.
- Tener una CLABE de 18 dígitos de una cuenta bancaria con CoDi habilitado.
- Tener tu RFC y tu nombre legal completo tal como aparecen en tu estado de cuenta.
- Tener una cuenta en el portal de pey (<https://portal.pey.mx>).

## 2. Registra tu tienda

1. Crea tu cuenta de comercio y entra a \`/alta\`.
2. Registra tu tienda. Recibirás un código de entrada y tu QR de entrada para tus compradores.
3. La tienda queda en modo demostración: funciona con pagos simulados mientras preparamos el cobro real.
4. Los productos se cargan desde \`/panel/productos\`, escaneando el código de barras o capturando nombre y precio en centavos enteros. También puedes empezar con el catálogo vacío.

## 3. Conecta tu cuenta CoDi

1. En el portal de pey crea tu cuenta de pago tipo CoDi y registra tu CLABE.
2. Espera la validación de tu banco: puede tardar hasta 5 días hábiles.
3. Cuando esté activa, crea una API key vinculada a esa cuenta y configura su webhook.
4. Captura la API key y el secreto del webhook únicamente en \`/alta/pagos/:storeId\`. No los envíes por chat, correo ni WhatsApp; este servidor MCP nunca los pide ni los acepta.

## 4. Catálogo y códigos de barras

- Si ya tienes un catálogo, compártelo como lista de productos con nombre, precio en centavos enteros y código de barras EAN-13 opcional.
- Si empiezas desde cero, arma la lista producto por producto con nombre y precio en centavos enteros.
- Si un producto no tiene código de barras, se le puede asignar un EAN-13 de uso interno con prefijo 20 para imprimir etiquetas; ese código solo sirve dentro de tu tienda.
- Si un producto ya tiene código, se conserva y se revisa su dígito verificador.

## 5. Nota de la hackatón

Durante la hackatón, solo la tienda del equipo (\`katia\`) cobra dinero real. Las demás tiendas
corren en modo demostración: la API key se revisa con un verificador simulado y no se envía a pey,
no se guarda y no se registra.`,
};

export const CODI_PEY_RESOURCE: ResourceDocument = {
  uri: 'al-tiro://docs/codi-pey-requirements',
  name: 'codi-pey-requirements',
  title: 'Requisitos de CoDi y pey',
  description:
    'Qué necesita un comercio para cobrar con CoDi a través de pey: cuenta, CLABE, API key, webhook y pruebas.',
  mimeType: 'text/markdown',
  text: `# Requisitos de CoDi y pey

CoDi es el pago que tu cliente hace desde su aplicación bancaria. Al Tiro crea la solicitud de pago
con tu propia cuenta de pey y recibe la confirmación por webhook; el dinero llega directo a tu
cuenta bancaria y Al Tiro nunca lo recibe, retiene ni reparte.

## Cuenta de pago CoDi

- Se crea en <https://portal.pey.mx> → **Finanzas** como cuenta de pago de tipo \`codi\`.
- Necesitas: alias interno, nombre legal completo del titular tal como aparece en tu estado de
  cuenta, CLABE de 18 dígitos con dígito verificador válido y banco con CoDi habilitado, entidad
  (\`PERSON\` o \`BUSINESS\`) y RFC (recomendado; 13 dígitos persona física, 12 persona moral).
- La cuenta pasa por \`PENDING\`, \`PROCESSING\`, \`ACTIVE\` o \`ERROR\`. El registro con Banxico puede
  tardar hasta 5 días hábiles; solo una cuenta \`ACTIVE\` puede recibir pagos.
- Requisitos para cobrar: persona física con actividad empresarial o persona moral, CLABE propia y
  validación de pey.

## API key y webhook

- Crea la API key en la sección **Desarrollador** del portal y vincúlala a tu cuenta CoDi.
- Una API key se vincula a una cuenta CoDi y a un webhook; cada comercio usa su propia key.
- Configura el webhook en esa key con la URL \`https://<host>/v1/webhooks/payments\`. El secreto
  empieza con \`whsec_\` y solo se muestra una vez.
- La API key y el secreto se capturan solo en \`/alta/pagos/:storeId\` (o en un gestor de secretos).
  No los compartas en el chat: este servidor MCP nunca los pide, acepta, guarda ni registra.

## Cobros y pruebas

- pey no tiene un entorno de pruebas separado: se prueba en producción con montos pequeños.
- Existe una cuenta bancaria de prueba que se activa de inmediato; los pagos enviados a ella no se
  reembolsan. En la práctica, cobra montos de MXN 1.00 o más: los montos menores a un peso pueden
  ser rechazados por el banco del pagador.
- Un QR de CoDi puede pagarse más de una vez antes de expirar; usa un QR por venta con expiración
  corta.
- Los webhooks usan Standard Webhooks y se verifican con el secreto \`whsec_\` de la key.
- Al Tiro no crea solicitudes de cobro ni lee cobros desde este servidor MCP de fase 1.

## Nota de la hackatón

Durante la hackatón, las tiendas fuera de \`LIVE_PAYMENT_STORES\` corren en modo demostración: la
key se revisa con un verificador simulado, nunca se envía a pey, no se guarda y no se registra.`,
};

export const AL_TIRO_MODEL_RESOURCE: ResourceDocument = {
  uri: 'al-tiro://docs/al-tiro-model',
  name: 'al-tiro-model',
  title: 'Modelo de Al Tiro',
  description: 'Resumen del modelo de cobro de Al Tiro a los comercios.',
  mimeType: 'text/markdown',
  text: `# Modelo de Al Tiro

Al Tiro cobra una tarifa mensual fija por tienda.

No cobra comisión por ventas.`,
};

export const BUNDLED_RESOURCES: readonly ResourceDocument[] = [
  MERCHANT_ONBOARDING_RESOURCE,
  CODI_PEY_RESOURCE,
  AL_TIRO_MODEL_RESOURCE,
];
