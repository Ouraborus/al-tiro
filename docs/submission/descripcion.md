# Al Tiro — descripción para el portal

**Categoría:** software de punto de venta y autoservicio para comercios que aceptan CoDi.

## Qué es

Al Tiro convierte el teléfono del cliente en la caja de la tienda. Un comercio que acepta CoDi se da
de alta, imprime su QR de entrada y sus clientes escanean los productos, pagan desde su app bancaria
y salen con un comprobante digital que el personal verifica en un solo escaneo. Sin terminal, sin comisión, sin fila.

## El problema

En México, **85% de las compras de hasta 500 pesos se pagan en efectivo** (ENIF 2024). CoDi existe
desde 2019, pero a finales de 2025 tenía **22.1 millones de cuentas y solo 1,081 comercios enrolados**
(Banxico). La red ya está; falta el software que la ponga a funcionar en la caja.

## Cómo usa la API de pey

Cada tienda conecta **su propia cuenta de pey**: los cobros se crean con su llave y se pagan en su
cuenta, así que Al Tiro nunca toca el dinero.

1. Al cerrar el carrito, el servidor llama a `POST /codi/pn` con un `paymentRequest` por el total,
   el teléfono del cliente y `metadata.checkoutId` (plano: pey rechaza los metadatos anidados).
2. El cliente autoriza en su banco. pey entrega el webhook firmado con **Standard Webhooks**
   (`webhook-id`, `webhook-timestamp`, `whsec_…`, HMAC sobre `id.timestamp.body`).
3. Al Tiro verifica la firma y encuentra la compra por `metadata.externalMetadata.checkoutId`,
   porque el webhook de push no trae el id de la solicitud.
4. Solo entonces el checkout pasa a `paid` y se emite el **comprobante firmado** (Ed25519).
5. Como red de seguridad, `GET /transaction/{id}` reconcilia los pagos cuyo webhook se perdió o
   llegó tarde: un checkout vencido que sí se pagó se liquida igual.

## El flujo

QR de la entrada → escanear productos con la cámara (PWA, sin instalar nada) → pagar con CoDi →
recibir un comprobante cuyo QR rota cada 15 segundos: una captura no sirve y el segundo escaneo se
detecta como reutilizado → el personal lo escanea en la salida y el servidor decide si basta el comprobante o conviene contar
la bolsa.

## Por qué es distinto

- **Sin comisión ni hardware**: suscripción plana; no hay terminal ni porcentaje de la venta.
- **Comprobante verificable**: el pago se confirma por webhook y el recibo se firma; el personal no
  revisa cada bolsa, verifica criptográficamente cada compra.
- **Revisión dirigida**: productos marcados y una tasa que se ajusta sola con las diferencias que
  encuentra cada tienda.
- **Alta de comercio en dos minutos**: `/alta` registra la tienda, copia un catálogo y entrega su QR.

## Evidencia real

El **1 de diciembre de 2026, 19:31**, se cobraron **MXN 1.00** con CoDi en producción, en la cuenta
propia de la tienda (no de Al Tiro): pey reporta `PAID` (transacción `01M8T6177G9W1T1TE7DBQ2Q2NV`) y el
comprobante se emitió **27 segundos** después, por la vía del webhook.

## Impacto

Con los promedios publicados de Tiendas 3B (3,346 tiendas, ticket de MXN 94.9) y el salario mínimo
2026, liberar 0.9 minutos por canasta equivale a **~10 horas por tienda al día** contra una
suscripción de MXN 499 al mes. Supuestos y pendientes en `docs/IMPACT.md`.

## Enlaces

Demo: https://al-tiro.onrender.com · Tienda real del equipo (registrada en `/alta`): `/s/katia` · Tienda simulada: `/s/demo` ·
Código: https://github.com/Ouraborus/al-tiro
