# Al Tiro — instrucciones de prueba

Todo se prueba desde un teléfono. La tienda **Demo** (`demo`) simula el pago; **Kati**
(`kati`, registrada en `/alta`) cobra real con la cuenta CoDi ofrecida por Hackatón. La raíz
(https://al-tiro.onrender.com) es la presentación pública: su botón **Inicio** entra a la app, la
pantalla del comprador es **`/tiendas`** y la guía paso a paso está en
https://al-tiro.onrender.com/#pruebas.

## 0. Antes de empezar

| | |
|---|---|
| URL | https://al-tiro.onrender.com |
| Navegador | Chrome o Safari en móvil; cámara con permiso |
| Primera carga | Sin arranque en frío (plan Starter) |
| Credenciales | Un solo login en `/entrar`; contraseña `al-tiro-demo` para las cuatro cuentas demo: `comprador@`, `demo@` (vendedor), `revisor@` y `admin@al-tiro.mx`. |

## 1. Flujo del cliente (≈5 minutos)

1. Abre **https://al-tiro.onrender.com/s/kati** (cobro real) o **/s/demo** (sin dinero, o escanea
   su QR). En **`/entrar`** usa **`comprador@al-tiro.mx`** / **`al-tiro-demo`**; vuelves a la tienda.
2. Pulsa **“Empezar a escanear”** y permite la cámara, o elige **“Escribir código”** y teclea el
   código de barras.
3. Escanea **dos productos** del catálogo de prueba:

   | Código | Producto | Precio |
   |---|---|---|
   | `7501055901425` | Leche deslactosada alpura 1 L | $28.50 |
   | `7501040095177` | Yogurt griego sin azúcar Yoplait 1 kg | $20.00 |

   Códigos para imprimir: `docs/demo/barcodes.html`. Para un artículo usa
   **`7509990000012`** (“Artículo de prueba”, **$1.00**).
4. Abre **“Ver carrito”**: verás el subtotal real, **«Descuento de demostración»** y **Total a pagar
   $0.01**; pulsa **“Pagar”**.
5. Escribe un **celular de 10 dígitos** (recibirá la solicitud CoDi en su app bancaria) y pulsa
   **“Pagar con CoDi”**.
6. Autoriza la solicitud en tu app bancaria: el cargo real de **$0.01** llega a la cuenta CoDi de
   Kati, no a Al Tiro.
7. Espera la confirmación (unos segundos): la pantalla cambia a **“¡Listo, al tiro!”** con
   comprobante, monto y un **QR que rota cada 15 segundos**.

**Sin dinero real**: usa **`/s/demo`** o la sección 6: el checkout muestra **“Aprobar pago”**, que
simula al banco.

## 2. Personal de la tienda (≈2 minutos)

1. Abre **https://al-tiro.onrender.com/staff**.
2. Entra en **`/entrar`** con **`revisor@al-tiro.mx`** / **`al-tiro-demo`** (ligado a `demo`).
3. Esta cuenta verifica **solo comprobantes de `demo`**; uno de `kati` responde **“Este comprobante
   es de otra tienda”**. El de un cobro real en `kati` lo verifica el equipo.
4. Pulsa **“Verificar comprobante”** y apunta la cámara al QR.
5. El servidor responde:
   - **“Comprobante válido”**: puede pasar.
   - **“Revisión rápida”**: muestra productos y total para contar la bolsa; elige **“Todo
     coincide”** o **“No coincide”**.
   - **“Este comprobante ya se escaneó”**: vuelve a escanear el mismo QR y verás el aviso; no se
     reutiliza, ni con una captura.

## 3. Alta de un comercio (≈2 minutos)

1. Abre **https://al-tiro.onrender.com/alta** (también enlazado al pie de la tienda).
2. Crea tu cuenta (nombre, correo, contraseña de 10+ caracteres) y elige **“Vendo en mi tienda”**, o
   entra con una existente.
3. Escribe el nombre del negocio y, si quieres, la sucursal.
4. Pulsa **“Crear mi tienda”**: obtienes **QR**, **código** y liga para abrirla.
5. Pulsa **“Conectar mis cobros con pey”**: la pantalla da la URL del webhook y pide API key y
   `whsec_…`; sin llaves, omítelo (la tienda funciona en **modo demostración**).
6. Vuelve a **“Abrir la entrada”**: la tienda nueva usa el catálogo de demostración copiado.

## 4. Panel de ventas con datos de demostración (≈1 minuto)

1. Abre **https://al-tiro.onrender.com/entrar** y entra con **`demo@al-tiro.mx`** /
   **`al-tiro-demo`**; te lleva a **`/panel`**.
2. Verás **`demo`** con una semana de ventas, comprobantes y revisiones de salida, y el aviso
   **“Datos de demostración”**.
3. Prueba **Hoy**, **7 días** y **30 días**, el gráfico y la tabla por hora.

Esa semana es **ficticia**: no es evidencia de uso real y `demo` nunca cobra. Las métricas de una
tienda nueva empiezan en cero.

## 4-bis. Vista de administración (≈1 minuto)

1. Abre **https://al-tiro.onrender.com/entrar** y entra con **`admin@al-tiro.mx`** /
   **`al-tiro-demo`**.
2. Verás **`/admin`**: tiendas con dueño, código, modo de cobro, ventas y revisiones de 30 días, más
   el directorio de cuentas (vendedores con sus tiendas; revisores con su vendedor y tiendas). Es
   **solo lectura**.
3. Las cuentas demo se ven completas; las reales, ocultas (`Esteban C.`, `1•••@gmail.com`), porque
   esta contraseña es pública.

## 5. Qué observar mientras pruebas

- El **QR del comprobante cambia cada 15 segundos**: una foto deja de servir.
- El pago **solo** aparece cuando pey confirma el cobro (webhook firmado o reconciliación); no hay “marcar como pagado”.
- La salida decide con **reglas de riesgo** (productos marcados, monto, azar).
- `https://al-tiro.onrender.com/health` muestra adaptadores y estado del webhook.

## 6. Correr todo en local, sin dinero

```bash
cp .env.example .env      # ADAPTERS=fake por defecto
npm install
npm run dev               # API en :3000, PWA en :5173
```

Abre **http://localhost:5173**: el inicio lista la tienda Demo y el checkout muestra **“Aprobar
pago”**, que simula al banco.

Sin `DATABASE_PATH`, la API usa una base **en memoria** (los datos se pierden al reiniciar); la demo
pública usa disco persistente (ver límites).

Pruebas del repositorio:

```bash
npm run build
npm test                  # 2,557 pruebas de unidad, integración y arquitectura
npm run test:e2e          # 160 pruebas de navegador (móvil, tablet y escritorio)
```

## 7. Límites conocidos

- La demo usa un **disco persistente**: tiendas y compras sobreviven reinicios y despliegues. No es
  archivo histórico: hay **retención** (visita y carrito, 24 h tras expirar; intentos sin
  comprobante, 7 días; comprobantes y pago, 12 meses, eliminados juntos).
- En Kati el cargo real es **MXN 0.01** con **«Descuento de demostración»**. Si un banco rechaza
  montos bajos (Banamex, `0264`, 1 dic 2026), el equipo puede subir `DEMO_DISCOUNT_CHARGE` a `1.00` en
  Render; en Kati ya se liquidaron cinco cobros de MXN 0.01 (11 y 14 dic).
- El QR de entrada se imprime desde el navegador con **“Imprimir el QR”**.

## 8. Contacto

Si algo falla, escribe a **[pendiente: correo del equipo]** con la hora y la pantalla; los registros
rastrean cada pago con su transacción de pey.
