# Al Tiro

> Escanea, paga y sal. Al tiro.

Autoescaneo para supermercados de descuento: el cliente escanea sus productos desde el teléfono, paga con **CoDi** (vía la API de pey) y sale con un pase verificable, sin hacer fila.

Proyecto para el **Hackatón México 2026** (hackatonmexico.com).

## Flujo
1. El cliente escanea el QR de entrada de la tienda → inicia una compra.
2. Escanea productos con la cámara (PWA, sin instalar nada).
3. Frutas y verduras: el personal del área de empaque las pesa y las agrega al carrito.
4. Paga con un Mensaje de Cobro CoDi generado con la API de pey.
5. El webhook de pey confirma el pago → se emite un **pase de salida** (QR).
6. El personal hace revisiones al azar desde el panel, ponderadas por el historial del cliente.

## Estructura
- `backend/` — API en Node: catálogo, carritos, cobro CoDi con pey, webhook y pases de salida.
- `pwa/` — App web progresiva del cliente y panel del empleado.
- `docs/` — Plan, decisiones y material de entrega.

## Configuración
```bash
cp .env.example .env   # llena tus credenciales de pey (NUNCA las subas al repo)
cd backend && npm install && npm run dev
```

## Aviso
Al Tiro es una propuesta independiente diseñada para supermercados de descuento como Tiendas 3B, que ya solo aceptan efectivo o CoDi. **No tiene relación ni alianza con Tiendas 3B, pey ni Banco de México.** La tienda de la demo es ficticia.
