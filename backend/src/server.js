import express from 'express';

const app = express();
app.use(express.json());

app.get('/health', (_req, res) => res.json({ ok: true, service: 'al-tiro' }));

// TODO(día 1-2): catálogo de prueba
// TODO(día 1-2): POST /carts            -> inicia compra desde el QR de entrada
// TODO(día 1-2): POST /carts/:id/items  -> agrega producto escaneado
// TODO(día 1-2): POST /carts/:id/charge -> genera Mensaje de Cobro CoDi con la API de pey
// TODO(día 1-2): POST /webhooks/pey     -> confirma el pago y emite el pase de salida
// TODO(día 6-7): GET  /exit-pass/:code  -> verificación del pase por el empleado

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Al Tiro backend en :${port}`));
