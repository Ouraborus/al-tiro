# Al Tiro — instrucciones de prueba

Todo se prueba desde un teléfono. La demo pública tiene dos tiendas: **`katia`**, la tienda del
equipo registrada en `/alta`, cobra **CoDi real** a su cuenta, y **`demo`** simula el banco, sin
mover dinero. La pantalla de inicio (https://al-tiro.onrender.com) enlaza a las dos.

## 0. Antes de empezar

| | |
|---|---|
| URL | https://al-tiro.onrender.com |
| Navegador | Chrome o Safari en móvil; cámara con permiso |
| Primera carga | El servicio queda despierto (plan Starter): no hay arranque en frío |
| Credenciales | Un solo login en `/entrar`, contraseña `al-tiro-demo` para las cuatro cuentas demo: `comprador@`, `demo@` (vendedor), `revisor@` y `admin@al-tiro.mx`. |

Si algo no responde, recarga una vez y avísanos: el servicio no duerme.

## 1. Flujo del cliente (≈5 minutos)

1. Abre **https://al-tiro.onrender.com/s/katia** para el cobro real, o **/s/demo** sin mover
   dinero (o escanea su QR). Te manda a **`/entrar`**: entra con
   **`comprador@al-tiro.mx`** / **`al-tiro-demo`** y vuelves a esa tienda.
2. Pulsa **“Empezar a escanear”** y permite la cámara; o elige **“Escribir código”** y teclea el
   código de barras.
3. Escanea **dos productos**. Puedes usar estos del catálogo de prueba:

   | Código | Producto | Precio |
   |---|---|---|
   | `7501055901425` | Leche deslactosada alpura 1 L | $28.50 |
   | `7501040095177` | Yogurt griego sin azúcar Yoplait 1 kg | $20.00 |

   La hoja `docs/demo/barcodes.html` tiene todos los códigos para imprimir. Para un cobro mínimo
   usa **`7509990000012`**: “Artículo de prueba”, **$1.00**.
4. Abre **“Ver carrito”**, revisa el total y pulsa **“Pagar”**.
5. Escribe un **celular de 10 dígitos** (recibirá la solicitud CoDi en su app bancaria) y pulsa
   **“Pagar con CoDi”**.
6. En la app del banco, **autoriza la solicitud**. El cobro llega a la cuenta de la tienda, no a
   Al Tiro.
7. Espera la confirmación: llega en segundos o, si tarda, el servidor consulta el cobro (hasta
   ~30 s). La pantalla cambia a **“¡Listo, al tiro!”** con el comprobante, el monto y un **QR que
   rota cada 15 segundos**.

**Si no quieres mover dinero real**, usa **`/s/demo`** o salta a la sección 6: el checkout muestra
**“Aprobar pago”**, que simula a tu banco con el mismo flujo.

## 2. Personal de la tienda (≈2 minutos)

1. Abre **https://al-tiro.onrender.com/staff**.
2. Entra en **`/entrar`** con **`revisor@al-tiro.mx`** / **`al-tiro-demo`** (ligado a la tienda
   `demo`). Es la única credencial del mostrador: no hay código de tienda ni PIN.
3. Esta cuenta verifica **solo comprobantes de `demo`**: si escaneas uno de `katia` responde
   **“Este comprobante es de otra tienda”**. El comprobante de un cobro real en `katia` lo
   verifica el equipo durante la evaluación (su cuenta no se publica).
4. Pulsa **“Verificar comprobante”** y apunta la cámara al QR del comprobante del cliente.
5. El servidor responde con uno de estos resultados:
   - **“Comprobante válido”**: puede pasar.
   - **“Revisión rápida”**: muestra la lista de productos y el total para contar la bolsa; elige
     **“Todo coincide”** o **“No coincide”** (queda registrado para las métricas).
   - **“Este comprobante ya se escaneó”**: el mismo QR no se reutiliza, ni con una captura.
6. Vuelve a escanear el mismo QR: verás el aviso de reutilización, que impide compartir un
   comprobante.

## 3. Alta de un comercio (≈2 minutos)

1. Abre **https://al-tiro.onrender.com/alta** (también hay un enlace al pie de la pantalla de la
   tienda).
2. Crea tu cuenta (nombre, correo y una contraseña de al menos 10 caracteres) y elige
   **“Vendo en mi tienda”**, o entra si ya la tienes.
3. Escribe el nombre del negocio y, si quieres, la sucursal.
4. Pulsa **“Crear mi tienda”**: obtienes el **QR**, el **código** y la liga para abrirla.
5. Pulsa **“Conectar mis cobros con pey”** si tienes llaves de pey: la pantalla te da la URL exacta
   del webhook y pide tu API key y el secreto `whsec_…`. Sin llaves puedes omitirlo: la tienda
   funciona en **modo demostración**.
6. Vuelve a **“Abrir la entrada”**: la tienda nueva funciona con el catálogo de demostración
   copiado.

## 4. Panel de ventas con datos de demostración (≈1 minuto)

1. Abre **https://al-tiro.onrender.com/entrar**.
2. Entra con el comercio publicado: correo **`demo@al-tiro.mx`**, contraseña **`al-tiro-demo`**; te
   lleva a **`/panel`**.
3. Verás la tienda **`demo`** con una semana de ventas, comprobantes y revisiones de salida, y
   arriba el aviso **“Datos de demostración”**.
4. Prueba los periodos **Hoy**, **7 días** y **30 días**, el gráfico y la tabla por hora.

Esa semana es **ficticia**: muestra el panel sin cobrar nada y no es evidencia de uso real. La
tienda de demostración nunca cobra dinero real. Las métricas de una tienda nueva en `/alta` empiezan
en cero y no muestran el aviso.

## 4-bis. Vista de administración (≈1 minuto)

1. Abre **https://al-tiro.onrender.com/entrar**.
2. Entra con **`admin@al-tiro.mx`** / **`al-tiro-demo`**.
3. Verás **`/admin`**: todas las tiendas con su dueño, código de entrada, modo de cobro, ventas y
   revisiones de los últimos 30 días, y el directorio de cuentas (cada vendedor con sus tiendas y
   cada revisor con su vendedor y tiendas asignadas). Es **solo lectura**: no cambia tiendas,
   cuentas ni pagos.
4. Las cuentas de demostración se ven completas. Las cuentas reales se ven ocultas
   (`Katia R.`, `k•••@gmail.com`): la contraseña de esta cuenta es pública y no debe abrir datos
   personales.

## 5. Qué observar mientras pruebas

- El **QR del comprobante cambia cada 15 segundos**: una foto deja de servir.
- El pago **solo** aparece cuando el webhook firmado confirma; no hay botón de “marcar como pagado”
  en el flujo del cliente.
- La salida decide con **reglas de riesgo** (productos marcados, monto, azar).
- `https://al-tiro.onrender.com/health` muestra el modo de adaptadores y el estado del webhook.

## 6. Correr todo en local, sin dinero

```bash
cp .env.example .env      # ADAPTERS=fake por defecto
npm install
npm run dev               # API en :3000, PWA en :5173
```

Abre **http://localhost:5173**: el inicio lista las dos tiendas. En este modo el checkout muestra
**“Aprobar pago”**: simula al banco y permite recorrer todo el flujo (pago, recibo,
verificación) sin CoDi.

En local, sin `DATABASE_PATH`, la API usa la base **en memoria**: los datos se pierden al reiniciar.
La demo pública usa un disco persistente (ver los límites conocidos).

Para correr las pruebas del repositorio:

```bash
npm run build
npm test                  # 1,969 pruebas de unidad, integración y arquitectura
npm run test:e2e          # 68 pruebas de navegador a 360×780
```

## 7. Límites conocidos

- La demo vive en un **disco persistente**: las tiendas que des de alta y sus compras sobreviven
  reinicios y despliegues. No es un archivo histórico: hay una **política de retención** (visita y
  carrito, 24 h después de expirar; intentos de pago sin comprobante, 7 días; comprobantes y su
  pago, 12 meses, y se eliminan juntos).
- Montos por debajo de **MXN 1.00** pueden ser rechazados por el banco del pagador (nos pasó con
  Banamex y el código `0264`); usa MXN 1.00 o más.
- El QR de entrada se imprime desde el navegador con el botón **“Imprimir el QR”**.

## 8. Contacto

Si algo falla durante la evaluación, escribe a **[pendiente: correo del equipo]** con la hora y la
pantalla donde ocurrió; los registros del servicio permiten rastrear cada pago con su transacción de
pey.
