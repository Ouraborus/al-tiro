# Al Tiro — descripción para el portal

**Categoría:** software de punto de venta y autoservicio para comercios que aceptan CoDi.

## Qué es

Al Tiro convierte el teléfono del cliente en la caja: el cliente escanea sus productos, paga con CoDi desde su app bancaria y sale con un comprobante digital que el personal
verifica en un escaneo. Sin terminal, sin comisión por venta, sin fila.

## El problema

**85% de las personas encuestadas usa efectivo con más frecuencia para compras de hasta $500**
(ENIF 2024). CoDi existe desde 2019; al 17 de noviembre de 2025 tenía **22.1 millones de cuentas
validadas** y, al cierre, **1,081 comercios inscritos** (Banxico). La red ya está; falta el
software en la caja.

## Cómo usa la API de pey

Cada tienda conecta **su cuenta de pey**: los cobros se crean con su llave y se pagan ahí;
Al Tiro nunca toca el dinero.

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

QR de entrada → escanear productos (PWA, sin instalar) → pagar con CoDi → comprobante con QR que
rota cada 15 segundos (una captura no sirve y se detecta la reutilización) → el personal lo escanea
y el servidor decide si conviene contar la bolsa.

## Por qué es distinto

- **Sin comisión por venta ni hardware**: cuota fija mensual por tienda; no hay terminal ni porcentaje.
- **Comprobante verificable**: el personal no revisa cada bolsa; verifica criptográficamente cada
  compra.
- **Revisión dirigida**: productos marcados y una tasa que se ajusta sola con las diferencias que
  encuentra cada tienda.
- **Alta en dos minutos**: `/alta` registra la tienda y entrega su QR.

## Evidencia real

El **14 de diciembre de 2026, 20:04:57**, **Kati** cobró **MXN 0.01** con CoDi en producción, a la
cuenta CoDi ofrecida por Hackatón (clave de rastreo `2026121440014CODI0000486482030`): el banco
confirmó el pago, Al Tiro emitió el comprobante y el personal validó la salida en el video. Son
**cinco cobros reales** de Kati en dos días.

## Impacto

CoDi tenía 22.1 millones de cuentas validadas al 17 de noviembre de 2025 y, al cierre de 2025,
1,081 comercios inscritos (Banxico). Al Tiro no publica estimaciones: muestra las ventas en
`/panel`.

## Enlaces

Demo: https://al-tiro.onrender.com · Kati cobra real (`/s/kati`) · Demo simula el pago (`/s/demo`) · Código: https://github.com/Ouraborus/al-tiro
