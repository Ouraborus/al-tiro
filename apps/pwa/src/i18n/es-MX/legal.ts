/**
 * legal copy namespaces (#194). Re-exported by `../es-MX.ts`, the single import surface.
 */

/**
 * Public privacy notice (`/privacidad`, #118). Describes what the system keeps today, checked
 * against the schema and services; the proposed shopper records of ADR-0005 are not here until
 * they exist. Also the privacy policy URL of the Google consent screen. Change the version and
 * date with every edit.
 */
export const privacy = {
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
} as const;
